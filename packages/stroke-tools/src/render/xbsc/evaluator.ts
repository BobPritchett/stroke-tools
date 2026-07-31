import type {
  XbscDerivative,
  XbscEnvelopePair,
  XbscEvaluation,
  XbscGeometryModel,
} from "./types.js";

interface PreparedXbsc {
  readonly knots: readonly number[];
  readonly start: number;
  readonly end: number;
}

function prepare(model: XbscGeometryModel): PreparedXbsc {
  const n = model.controlPoints.length - 1;
  const knots: number[] = [];
  if (n >= model.degree) {
    for (let index = 0; index <= n + model.degree + 1; index += 1) {
      knots.push(index < model.degree + 1 ? 0 : index > n ? n - model.degree + 1 : index - model.degree);
    }
  }
  return { knots, start: knots[model.degree] ?? 0, end: knots[n + 1] ?? 0 };
}

export class XbscEvaluator {
  readonly #prepared: PreparedXbsc;

  constructor(readonly model: XbscGeometryModel) {
    this.#prepared = prepare(model);
  }

  get valid(): boolean {
    return this.model.controlPoints.length >= this.model.degree + 1;
  }

  get domain(): readonly [number, number] {
    return [this.#prepared.start, this.#prepared.end];
  }

  #clamp(u: number): number {
    return Math.max(this.#prepared.start, Math.min(u, this.#prepared.end));
  }

  #findSpan(u: number): number {
    const n = this.model.controlPoints.length - 1;
    const { knots } = this.#prepared;
    if (u >= knots[n + 1]!) return n;
    if (u <= knots[this.model.degree]!) return this.model.degree;
    let low = this.model.degree;
    let high = n + 1;
    let middle = (low + high) >> 1;
    while (u < knots[middle]! || u >= knots[middle + 1]!) {
      if (u < knots[middle]!) high = middle;
      else low = middle;
      middle = (low + high) >> 1;
    }
    return middle;
  }

  #basis(span: number, u: number, degree = this.model.degree): number[] {
    const values = new Array<number>(degree + 1).fill(0);
    const left = new Array<number>(degree + 1).fill(0);
    const right = new Array<number>(degree + 1).fill(0);
    values[0] = 1;
    for (let column = 1; column <= degree; column += 1) {
      left[column] = u - this.#prepared.knots[span + 1 - column]!;
      right[column] = this.#prepared.knots[span + column]! - u;
      let saved = 0;
      for (let row = 0; row < column; row += 1) {
        const denominator = right[row + 1]! + left[column - row]!;
        const temporary = denominator === 0 ? 0 : values[row]! / denominator;
        values[row] = saved + right[row + 1]! * temporary;
        saved = left[column - row]! * temporary;
      }
      values[column] = saved;
    }
    return values;
  }

  #basisDerivatives(span: number, u: number): number[] {
    const degree = this.model.degree;
    const values = new Array<number>(degree + 1).fill(0);
    if (degree === 0) return values;
    const lower = this.#basis(span, u, degree - 1);
    for (let offset = 0; offset <= degree; offset += 1) {
      const index = span - degree + offset;
      const firstDenominator = this.#prepared.knots[index + degree]! - this.#prepared.knots[index]!;
      const secondDenominator = this.#prepared.knots[index + degree + 1]! - this.#prepared.knots[index + 1]!;
      if (firstDenominator !== 0 && offset >= 1) values[offset]! += degree / firstDenominator * lower[offset - 1]!;
      if (secondDenominator !== 0 && offset <= degree - 1) values[offset]! -= degree / secondDenominator * lower[offset]!;
    }
    return values;
  }

  evaluate(u: number): XbscEvaluation {
    if (!this.valid) return { u, center: { x: 0, y: 0 }, leftRadius: 0, rightRadius: 0 };
    const n = this.model.controlPoints.length - 1;
    if (u >= this.#prepared.end - 1e-12) {
      const control = this.model.controlPoints[n]!;
      return { u: this.#prepared.end, center: { ...control.position }, leftRadius: control.leftRadius, rightRadius: control.rightRadius };
    }
    const parameter = this.#clamp(u);
    const span = this.#findSpan(parameter);
    const basis = this.#basis(span, parameter);
    let x = 0;
    let y = 0;
    let leftRadius = 0;
    let rightRadius = 0;
    for (let offset = 0; offset <= this.model.degree; offset += 1) {
      const control = this.model.controlPoints[span - this.model.degree + offset]!;
      x += basis[offset]! * control.position.x;
      y += basis[offset]! * control.position.y;
      leftRadius += basis[offset]! * control.leftRadius;
      rightRadius += basis[offset]! * control.rightRadius;
    }
    return { u: parameter, center: { x, y }, leftRadius, rightRadius };
  }

  derivative(u: number): XbscDerivative {
    if (!this.valid) return { x: 0, y: 0, leftRadiusRate: 0, rightRadiusRate: 0 };
    const parameter = this.#clamp(u);
    const span = this.#findSpan(parameter);
    const derivatives = this.#basisDerivatives(span, parameter);
    let x = 0;
    let y = 0;
    let leftRadiusRate = 0;
    let rightRadiusRate = 0;
    for (let offset = 0; offset <= this.model.degree; offset += 1) {
      const control = this.model.controlPoints[span - this.model.degree + offset]!;
      x += derivatives[offset]! * control.position.x;
      y += derivatives[offset]! * control.position.y;
      leftRadiusRate += derivatives[offset]! * control.leftRadius;
      rightRadiusRate += derivatives[offset]! * control.rightRadius;
    }
    return { x, y, leftRadiusRate, rightRadiusRate };
  }

  envelope(u: number): XbscEnvelopePair {
    const value = this.evaluate(u);
    const derivative = this.derivative(u);
    const speed = Math.hypot(derivative.x, derivative.y);
    if (speed < 1e-12) {
      return { left: value.center, right: value.center, leftAdmissible: false, rightAdmissible: false };
    }
    const tangent = { x: derivative.x / speed, y: derivative.y / speed };
    const normal = { x: -tangent.y, y: tangent.x };
    const side = (radius: number, rate: number, sign: 1 | -1) => {
      const rawSine = -rate / speed;
      const sine = Math.max(-1, Math.min(1, rawSine));
      const cosine = Math.sqrt(Math.max(0, 1 - sine * sine));
      return {
        point: {
          x: value.center.x + tangent.x * radius * sine + normal.x * sign * radius * cosine,
          y: value.center.y + tangent.y * radius * sine + normal.y * sign * radius * cosine,
        },
        admissible: Math.abs(rawSine) < 1,
      };
    };
    const left = side(value.leftRadius, derivative.leftRadiusRate, 1);
    const right = side(value.rightRadius, derivative.rightRadiusRate, -1);
    return { left: left.point, right: right.point, leftAdmissible: left.admissible, rightAdmissible: right.admissible };
  }
}

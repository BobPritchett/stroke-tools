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

export function xbscEnvelopeFrom(value: XbscEvaluation, derivative: XbscDerivative): XbscEnvelopePair {
  const speed = Math.hypot(derivative.x, derivative.y);
  if (speed < 1e-12) {
    return {
      left: { x: value.center.x, y: value.center.y },
      right: { x: value.center.x, y: value.center.y },
      leftAdmissible: false,
      rightAdmissible: false,
    };
  }
  const tangentX = derivative.x / speed;
  const tangentY = derivative.y / speed;
  const normalX = -tangentY;
  const normalY = tangentX;

  const leftRawSine = -derivative.leftRadiusRate / speed;
  const leftSine = Math.max(-1, Math.min(1, leftRawSine));
  const leftCosine = Math.sqrt(Math.max(0, 1 - leftSine * leftSine));

  const rightRawSine = -derivative.rightRadiusRate / speed;
  const rightSine = Math.max(-1, Math.min(1, rightRawSine));
  const rightCosine = Math.sqrt(Math.max(0, 1 - rightSine * rightSine));

  return {
    left: {
      x: value.center.x + tangentX * value.leftRadius * leftSine + normalX * value.leftRadius * leftCosine,
      y: value.center.y + tangentY * value.leftRadius * leftSine + normalY * value.leftRadius * leftCosine,
    },
    right: {
      x: value.center.x + tangentX * value.rightRadius * rightSine - normalX * value.rightRadius * rightCosine,
      y: value.center.y + tangentY * value.rightRadius * rightSine - normalY * value.rightRadius * rightCosine,
    },
    leftAdmissible: Math.abs(leftRawSine) < 1,
    rightAdmissible: Math.abs(rightRawSine) < 1,
  };
}

export class XbscEvaluator {
  readonly #prepared: PreparedXbsc;
  readonly #basisValues: Float64Array;
  readonly #lowerValues: Float64Array;
  readonly #derivValues: Float64Array;
  readonly #left: Float64Array;
  readonly #right: Float64Array;

  constructor(readonly model: XbscGeometryModel) {
    this.#prepared = prepare(model);
    const size = model.degree + 1;
    this.#basisValues = new Float64Array(size);
    this.#lowerValues = new Float64Array(size);
    this.#derivValues = new Float64Array(size);
    this.#left = new Float64Array(size);
    this.#right = new Float64Array(size);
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

  #computeBasis(span: number, u: number, includeDerivatives: boolean): void {
    const degree = this.model.degree;
    const knots = this.#prepared.knots;
    const values = this.#basisValues;
    const lower = this.#lowerValues;
    const left = this.#left;
    const right = this.#right;
    values[0] = 1;
    if (includeDerivatives && degree === 1) {
      lower[0] = 1;
    }
    for (let column = 1; column <= degree; column += 1) {
      left[column] = u - knots[span + 1 - column]!;
      right[column] = knots[span + column]! - u;
      let saved = 0;
      for (let row = 0; row < column; row += 1) {
        const denominator = right[row + 1]! + left[column - row]!;
        const temporary = denominator === 0 ? 0 : values[row]! / denominator;
        values[row] = saved + right[row + 1]! * temporary;
        saved = left[column - row]! * temporary;
      }
      values[column] = saved;
      if (includeDerivatives && column === degree - 1) {
        for (let index = 0; index <= column; index += 1) lower[index] = values[index]!;
      }
    }
    if (!includeDerivatives) return;
    const derivatives = this.#derivValues;
    for (let offset = 0; offset <= degree; offset += 1) {
      const index = span - degree + offset;
      const firstDenominator = knots[index + degree]! - knots[index]!;
      const secondDenominator = knots[index + degree + 1]! - knots[index + 1]!;
      let value = 0;
      if (firstDenominator !== 0 && offset >= 1) value += (degree / firstDenominator) * lower[offset - 1]!;
      if (secondDenominator !== 0 && offset <= degree - 1) value -= (degree / secondDenominator) * lower[offset]!;
      derivatives[offset] = value;
    }
  }

  evaluateWithDerivative(u: number): { readonly evaluation: XbscEvaluation; readonly derivative: XbscDerivative } {
    if (!this.valid) {
      return {
        evaluation: { u, center: { x: 0, y: 0 }, leftRadius: 0, rightRadius: 0 },
        derivative: { x: 0, y: 0, leftRadiusRate: 0, rightRadiusRate: 0 },
      };
    }
    const degree = this.model.degree;
    const n = this.model.controlPoints.length - 1;
    const parameter = this.#clamp(u);
    const span = this.#findSpan(parameter);
    this.#computeBasis(span, parameter, true);

    let dx = 0;
    let dy = 0;
    let dLeft = 0;
    let dRight = 0;
    const derivatives = this.#derivValues;
    for (let offset = 0; offset <= degree; offset += 1) {
      const control = this.model.controlPoints[span - degree + offset]!;
      const weight = derivatives[offset]!;
      dx += weight * control.position.x;
      dy += weight * control.position.y;
      dLeft += weight * control.leftRadius;
      dRight += weight * control.rightRadius;
    }

    if (u >= this.#prepared.end) {
      const control = this.model.controlPoints[n]!;
      return {
        evaluation: {
          u: this.#prepared.end,
          center: { x: control.position.x, y: control.position.y },
          leftRadius: control.leftRadius,
          rightRadius: control.rightRadius,
        },
        derivative: { x: dx, y: dy, leftRadiusRate: dLeft, rightRadiusRate: dRight },
      };
    }

    let x = 0;
    let y = 0;
    let leftRadius = 0;
    let rightRadius = 0;
    const basis = this.#basisValues;
    for (let offset = 0; offset <= degree; offset += 1) {
      const control = this.model.controlPoints[span - degree + offset]!;
      const weight = basis[offset]!;
      x += weight * control.position.x;
      y += weight * control.position.y;
      leftRadius += weight * control.leftRadius;
      rightRadius += weight * control.rightRadius;
    }
    return {
      evaluation: { u: parameter, center: { x, y }, leftRadius, rightRadius },
      derivative: { x: dx, y: dy, leftRadiusRate: dLeft, rightRadiusRate: dRight },
    };
  }

  evaluate(u: number): XbscEvaluation {
    if (!this.valid) return { u, center: { x: 0, y: 0 }, leftRadius: 0, rightRadius: 0 };
    const n = this.model.controlPoints.length - 1;
    if (u >= this.#prepared.end) {
      const control = this.model.controlPoints[n]!;
      return {
        u: this.#prepared.end,
        center: { x: control.position.x, y: control.position.y },
        leftRadius: control.leftRadius,
        rightRadius: control.rightRadius,
      };
    }
    const parameter = this.#clamp(u);
    const span = this.#findSpan(parameter);
    this.#computeBasis(span, parameter, false);
    const basis = this.#basisValues;
    let x = 0;
    let y = 0;
    let leftRadius = 0;
    let rightRadius = 0;
    for (let offset = 0; offset <= this.model.degree; offset += 1) {
      const control = this.model.controlPoints[span - this.model.degree + offset]!;
      const weight = basis[offset]!;
      x += weight * control.position.x;
      y += weight * control.position.y;
      leftRadius += weight * control.leftRadius;
      rightRadius += weight * control.rightRadius;
    }
    return { u: parameter, center: { x, y }, leftRadius, rightRadius };
  }

  derivative(u: number): XbscDerivative {
    if (!this.valid) return { x: 0, y: 0, leftRadiusRate: 0, rightRadiusRate: 0 };
    const parameter = this.#clamp(u);
    const span = this.#findSpan(parameter);
    this.#computeBasis(span, parameter, true);
    const derivatives = this.#derivValues;
    let x = 0;
    let y = 0;
    let leftRadiusRate = 0;
    let rightRadiusRate = 0;
    for (let offset = 0; offset <= this.model.degree; offset += 1) {
      const control = this.model.controlPoints[span - this.model.degree + offset]!;
      const weight = derivatives[offset]!;
      x += weight * control.position.x;
      y += weight * control.position.y;
      leftRadiusRate += weight * control.leftRadius;
      rightRadiusRate += weight * control.rightRadius;
    }
    return { x, y, leftRadiusRate, rightRadiusRate };
  }

  envelope(u: number): XbscEnvelopePair {
    const { evaluation, derivative } = this.evaluateWithDerivative(u);
    return xbscEnvelopeFrom(evaluation, derivative);
  }
}

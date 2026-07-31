import type {
  DbscControlDisk,
  DbscDerivative,
  DbscEnvelopePointPair,
  DbscEvaluation,
  DbscModel,
} from "./types.js";

interface PreparedDbsc {
  readonly disks: readonly DbscControlDisk[];
  readonly knots: readonly number[];
  readonly degree: number;
  readonly closed: boolean;
  readonly start: number;
  readonly end: number;
}

function prepare(model: DbscModel): PreparedDbsc {
  const disks = model.closed && model.controlDisks.length > model.degree
    ? [...model.controlDisks, ...model.controlDisks.slice(0, model.degree)]
    : [...model.controlDisks];
  const n = disks.length - 1;
  const knots: number[] = [];
  if (n >= model.degree) {
    if (model.closed) {
      for (let index = 0; index < disks.length + model.degree + 1; index += 1) knots.push(index - model.degree);
    } else {
      for (let index = 0; index <= n + model.degree + 1; index += 1) {
        knots.push(index < model.degree + 1 ? 0 : index > n ? n - model.degree + 1 : index - model.degree);
      }
    }
  }
  return {
    disks,
    knots,
    degree: model.degree,
    closed: model.closed,
    start: knots[model.degree] ?? 0,
    end: knots[n + 1] ?? 0,
  };
}

export class DbscEvaluator {
  readonly #prepared: PreparedDbsc;

  constructor(readonly model: DbscModel) {
    this.#prepared = prepare(model);
  }

  get valid(): boolean {
    return this.#prepared.disks.length >= this.#prepared.degree + 1;
  }

  get domain(): readonly [number, number] {
    return [this.#prepared.start, this.#prepared.end];
  }

  get preparedControlDiskCount(): number {
    return this.#prepared.disks.length;
  }

  #clamp(u: number): number {
    const { start, end, closed } = this.#prepared;
    if (closed) {
      const period = end - start;
      return period === 0 ? start : start + (((u - start) % period) + period) % period;
    }
    return Math.max(start, Math.min(u, end));
  }

  #findSpan(u: number): number {
    const { disks, degree, knots } = this.#prepared;
    const n = disks.length - 1;
    if (u >= knots[n + 1]!) return n;
    if (u <= knots[degree]!) return degree;
    let low = degree;
    let high = n + 1;
    let middle = (low + high) >> 1;
    while (u < knots[middle]! || u >= knots[middle + 1]!) {
      if (u < knots[middle]!) high = middle;
      else low = middle;
      middle = (low + high) >> 1;
    }
    return middle;
  }

  #basis(span: number, u: number, degree = this.#prepared.degree): number[] {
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
    const { degree, knots } = this.#prepared;
    const values = new Array<number>(degree + 1).fill(0);
    if (degree === 0) return values;
    const lower = this.#basis(span, u, degree - 1);
    for (let offset = 0; offset <= degree; offset += 1) {
      const index = span - degree + offset;
      const firstDenominator = knots[index + degree]! - knots[index]!;
      const secondDenominator = knots[index + degree + 1]! - knots[index + 1]!;
      let value = 0;
      if (firstDenominator !== 0 && offset >= 1) value += degree / firstDenominator * lower[offset - 1]!;
      if (secondDenominator !== 0 && offset <= degree - 1) value -= degree / secondDenominator * lower[offset]!;
      values[offset] = value;
    }
    return values;
  }

  evaluate(u: number): DbscEvaluation {
    if (!this.valid) return { u, center: { x: 0, y: 0 }, radius: 0 };
    const { disks, closed, end, degree } = this.#prepared;
    const n = disks.length - 1;
    if (!closed && u >= end - 1e-9) {
      const disk = disks[n]!;
      return { u: end, center: disk.center, radius: disk.radius };
    }
    const parameter = this.#clamp(u);
    const span = this.#findSpan(parameter);
    const basis = this.#basis(span, parameter);
    let x = 0;
    let y = 0;
    let radius = 0;
    for (let offset = 0; offset <= degree; offset += 1) {
      const disk = disks[span - degree + offset]!;
      x += basis[offset]! * disk.center.x;
      y += basis[offset]! * disk.center.y;
      radius += basis[offset]! * disk.radius;
    }
    return { u: parameter, center: { x, y }, radius };
  }

  derivative(u: number): DbscDerivative {
    if (!this.valid) return { x: 0, y: 0, radiusRate: 0 };
    const parameter = this.#clamp(u);
    const span = this.#findSpan(parameter);
    const derivatives = this.#basisDerivatives(span, parameter);
    let x = 0;
    let y = 0;
    let radiusRate = 0;
    for (let offset = 0; offset <= this.#prepared.degree; offset += 1) {
      const disk = this.#prepared.disks[span - this.#prepared.degree + offset]!;
      x += derivatives[offset]! * disk.center.x;
      y += derivatives[offset]! * disk.center.y;
      radiusRate += derivatives[offset]! * disk.radius;
    }
    return { x, y, radiusRate };
  }

  predecessorV1Derivative(u: number): DbscDerivative {
    if (!this.valid) return { x: 0, y: 0, radiusRate: 0 };
    const [start, end] = this.domain;
    if (!this.model.closed && (u <= start || u >= end)) {
      const disks = this.model.controlDisks;
      const first = u <= start ? disks[0]! : disks[disks.length - 2]!;
      const second = u <= start ? disks[1]! : disks[disks.length - 1]!;
      const x = second.center.x - first.center.x;
      const y = second.center.y - first.center.y;
      const length = Math.hypot(x, y);
      if (length > 0.0001) {
        return { x: x / length, y: y / length, radiusRate: (second.radius - first.radius) / length };
      }
    }
    return this.derivative(u);
  }

  envelope(u: number): DbscEnvelopePointPair {
    const disk = this.evaluate(u);
    const derivative = this.derivative(u);
    const velocity = Math.hypot(derivative.x, derivative.y);
    if (velocity < 1e-12) {
      return { left: disk.center, right: disk.center, admissible: false };
    }
    const ratio = -derivative.radiusRate / velocity;
    const sine = Math.max(-1, Math.min(1, ratio));
    const cosine = Math.sqrt(Math.max(0, 1 - sine * sine));
    const tangentX = derivative.x / velocity;
    const tangentY = derivative.y / velocity;
    const normalX = -tangentY;
    const normalY = tangentX;
    const tangentOffsetX = tangentX * disk.radius * sine;
    const tangentOffsetY = tangentY * disk.radius * sine;
    const normalOffsetX = normalX * disk.radius * cosine;
    const normalOffsetY = normalY * disk.radius * cosine;
    return {
      left: {
        x: disk.center.x + tangentOffsetX + normalOffsetX,
        y: disk.center.y + tangentOffsetY + normalOffsetY,
      },
      right: {
        x: disk.center.x + tangentOffsetX - normalOffsetX,
        y: disk.center.y + tangentOffsetY - normalOffsetY,
      },
      admissible: Math.abs(ratio) < 1,
    };
  }

  isAdmissible(u: number, margin = 0): boolean {
    const derivative = this.derivative(u);
    return Math.abs(derivative.radiusRate) < Math.hypot(derivative.x, derivative.y) * (1 - margin);
  }
}

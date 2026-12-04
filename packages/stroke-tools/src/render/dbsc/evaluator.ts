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

export function dbscEnvelopeFrom(disk: DbscEvaluation, derivative: DbscDerivative): DbscEnvelopePointPair {
  const velocity = Math.hypot(derivative.x, derivative.y);
  if (velocity < 1e-12) {
    return {
      left: { x: disk.center.x, y: disk.center.y },
      right: { x: disk.center.x, y: disk.center.y },
      admissible: false,
    };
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

export class DbscEvaluator {
  readonly #prepared: PreparedDbsc;
  readonly #basisValues: Float64Array;
  readonly #lowerValues: Float64Array;
  readonly #derivValues: Float64Array;
  readonly #left: Float64Array;
  readonly #right: Float64Array;

  constructor(readonly model: DbscModel) {
    this.#prepared = prepare(model);
    const size = this.#prepared.degree + 1;
    this.#basisValues = new Float64Array(size);
    this.#lowerValues = new Float64Array(size);
    this.#derivValues = new Float64Array(size);
    this.#left = new Float64Array(size);
    this.#right = new Float64Array(size);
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

  #wrap(u: number): number {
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

  /** Computes N_{i,p}(u) into #basisValues and optionally N'_{i,p}(u) into #derivValues in a single pass. */
  #computeBasis(span: number, u: number, includeDerivatives: boolean): void {
    const { degree, knots } = this.#prepared;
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

  evaluateWithDerivative(u: number): { readonly evaluation: DbscEvaluation; readonly derivative: DbscDerivative } {
    if (!this.valid) {
      return {
        evaluation: { u, center: { x: 0, y: 0 }, radius: 0 },
        derivative: { x: 0, y: 0, radiusRate: 0 },
      };
    }
    const { disks, closed, end, degree } = this.#prepared;
    const n = disks.length - 1;
    const parameter = this.#wrap(u);
    const span = this.#findSpan(parameter);
    this.#computeBasis(span, parameter, true);
    const reportedU = closed ? u : parameter;

    let dx = 0;
    let dy = 0;
    let dr = 0;
    const derivatives = this.#derivValues;
    for (let offset = 0; offset <= degree; offset += 1) {
      const disk = disks[span - degree + offset]!;
      const weight = derivatives[offset]!;
      dx += weight * disk.center.x;
      dy += weight * disk.center.y;
      dr += weight * disk.radius;
    }

    if (!closed && u >= end) {
      const disk = disks[n]!;
      return {
        evaluation: { u: end, center: { x: disk.center.x, y: disk.center.y }, radius: disk.radius },
        derivative: { x: dx, y: dy, radiusRate: dr },
      };
    }

    let x = 0;
    let y = 0;
    let radius = 0;
    const basis = this.#basisValues;
    for (let offset = 0; offset <= degree; offset += 1) {
      const disk = disks[span - degree + offset]!;
      const weight = basis[offset]!;
      x += weight * disk.center.x;
      y += weight * disk.center.y;
      radius += weight * disk.radius;
    }
    return {
      evaluation: { u: reportedU, center: { x, y }, radius },
      derivative: { x: dx, y: dy, radiusRate: dr },
    };
  }

  evaluate(u: number): DbscEvaluation {
    if (!this.valid) return { u, center: { x: 0, y: 0 }, radius: 0 };
    const { disks, closed, end, degree } = this.#prepared;
    const n = disks.length - 1;
    if (!closed && u >= end) {
      const disk = disks[n]!;
      return { u: end, center: { x: disk.center.x, y: disk.center.y }, radius: disk.radius };
    }
    const parameter = this.#wrap(u);
    const span = this.#findSpan(parameter);
    this.#computeBasis(span, parameter, false);
    const basis = this.#basisValues;
    let x = 0;
    let y = 0;
    let radius = 0;
    for (let offset = 0; offset <= degree; offset += 1) {
      const disk = disks[span - degree + offset]!;
      const weight = basis[offset]!;
      x += weight * disk.center.x;
      y += weight * disk.center.y;
      radius += weight * disk.radius;
    }
    return { u: closed ? u : parameter, center: { x, y }, radius };
  }

  derivative(u: number): DbscDerivative {
    if (!this.valid) return { x: 0, y: 0, radiusRate: 0 };
    const { disks, degree } = this.#prepared;
    const parameter = this.#wrap(u);
    const span = this.#findSpan(parameter);
    this.#computeBasis(span, parameter, true);
    const derivatives = this.#derivValues;
    let x = 0;
    let y = 0;
    let radiusRate = 0;
    for (let offset = 0; offset <= degree; offset += 1) {
      const disk = disks[span - degree + offset]!;
      const weight = derivatives[offset]!;
      x += weight * disk.center.x;
      y += weight * disk.center.y;
      radiusRate += weight * disk.radius;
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
    const { evaluation, derivative } = this.evaluateWithDerivative(u);
    return dbscEnvelopeFrom(evaluation, derivative);
  }

  isAdmissible(u: number, margin = 0): boolean {
    const derivative = this.derivative(u);
    return Math.abs(derivative.radiusRate) < Math.hypot(derivative.x, derivative.y) * (1 - margin);
  }
}

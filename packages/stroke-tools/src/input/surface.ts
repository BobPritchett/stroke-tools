import type { RecordingSurface } from "../data/types.js";
import type { SurfaceSnapshotMetrics } from "./capture-types.js";

function finitePositive(value: number | undefined, name: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(`${name} must be finite and positive`);
  return value;
}

/** Creates one reproducible client-to-logical mapping for a complete recording. */
export function createStableSurfaceSnapshot(metrics: SurfaceSnapshotMetrics): RecordingSurface {
  const { clientRect, logicalWidth, logicalHeight } = metrics;
  if (![clientRect.x, clientRect.y, clientRect.width, clientRect.height, logicalWidth, logicalHeight].every(Number.isFinite)) {
    throw new RangeError("surface dimensions must be finite");
  }
  if (clientRect.width <= 0 || clientRect.height <= 0 || logicalWidth <= 0 || logicalHeight <= 0) {
    throw new RangeError("surface widths and heights must be positive");
  }
  const scaleX = logicalWidth / clientRect.width;
  const scaleY = logicalHeight / clientRect.height;
  const orientationAngle = metrics.orientationAngle;
  if (orientationAngle !== undefined && (!Number.isFinite(orientationAngle) || orientationAngle < 0 || orientationAngle >= 360)) {
    throw new RangeError("orientationAngle must be in [0, 360)");
  }
  return {
    logicalWidth,
    logicalHeight,
    clientRect: { ...clientRect },
    clientToLogical: [scaleX, 0, 0, scaleY, -clientRect.x * scaleX, -clientRect.y * scaleY],
    ...(finitePositive(metrics.devicePixelRatio, "devicePixelRatio") === undefined ? {} : { devicePixelRatio: metrics.devicePixelRatio }),
    ...(finitePositive(metrics.viewportWidth, "viewportWidth") === undefined ? {} : { viewportWidth: metrics.viewportWidth }),
    ...(finitePositive(metrics.viewportHeight, "viewportHeight") === undefined ? {} : { viewportHeight: metrics.viewportHeight }),
    ...(finitePositive(metrics.visualViewportScale, "visualViewportScale") === undefined ? {} : { visualViewportScale: metrics.visualViewportScale }),
    ...(orientationAngle === undefined ? {} : {
      orientation: {
        angle: orientationAngle,
        ...(metrics.orientationType === undefined ? {} : { type: metrics.orientationType }),
      },
    }),
  };
}

export function snapshotBrowserSurface(
  element: Element,
  logicalWidth: number,
  logicalHeight: number,
  browserWindow: Window = window,
): RecordingSurface {
  const rectangle = element.getBoundingClientRect();
  const orientation = browserWindow.screen.orientation;
  return createStableSurfaceSnapshot({
    clientRect: { x: rectangle.x, y: rectangle.y, width: rectangle.width, height: rectangle.height },
    logicalWidth,
    logicalHeight,
    devicePixelRatio: browserWindow.devicePixelRatio,
    viewportWidth: browserWindow.innerWidth,
    viewportHeight: browserWindow.innerHeight,
    ...(browserWindow.visualViewport ? { visualViewportScale: browserWindow.visualViewport.scale } : {}),
    ...(orientation ? { orientationAngle: orientation.angle, orientationType: orientation.type } : {}),
  });
}

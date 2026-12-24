interface IsometricPoint3d {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface IsometricPoint2d {
  readonly x: number;
  readonly y: number;
}

export function projectIsometricPoint(
  point: IsometricPoint3d,
): IsometricPoint2d {
  return { x: point.x - point.y, y: (point.x + point.y) / 2 - point.z };
}

export function unprojectIsometricDelta(
  delta: IsometricPoint2d,
  scale: number,
): { readonly x: number; readonly y: number } {
  return {
    x: (delta.y + delta.x / 2) / scale,
    y: (delta.y - delta.x / 2) / scale,
  };
}

export function pointsAttribute(points: readonly IsometricPoint2d[]): string {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

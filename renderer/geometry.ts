import type {
  DwgArcEntity, DwgAttribEntity, DwgBoundaryPath, DwgCircleEntity, DwgDatabase,
  DwgDimensionEntity, DwgEllipseEntity, DwgEntity, DwgHatchEntity, DwgInsertEntity,
  DwgLineEntity, DwgLWPolylineEntity, DwgMTextEntity, DwgPolyline2dEntity,
  DwgPolyline3dEntity, DwgSolidEntity, DwgSplineEntity, DwgTextEntity, DwgTraceEntity,
  DwgAttdefEntity,
} from '@mlightcad/libredwg-web';

type Supported = DwgArcEntity | DwgAttribEntity | DwgCircleEntity | DwgDimensionEntity
  | DwgEllipseEntity | DwgHatchEntity | DwgInsertEntity | DwgLineEntity | DwgLWPolylineEntity
  | DwgMTextEntity | DwgPolyline2dEntity | DwgPolyline3dEntity | DwgSolidEntity | DwgSplineEntity
  | DwgTextEntity | DwgTraceEntity | DwgAttdefEntity;
import type { Bounds, Drawing, Label, Matrix, Point, Style } from './protocol';

const identity: Matrix = [1, 0, 0, 1, 0, 0];
const turn = Math.PI * 2;
const origin = { x: 0, y: 0 };
const fixedColors = ['#ffffff', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff', '#808080', '#c0c0c0'];
const grays = ['#333333', '#505050', '#696969', '#828282', '#bebebe', '#ffffff'];

function rgb(color: number) {
  return '#' + (color & 0xffffff).toString(16).padStart(6, '0');
}

function aci(index: number) {
  if (index < 10) return fixedColors[index] ?? fixedColors[7];
  if (index >= 250) return grays[index - 250] ?? fixedColors[7];
  const hue = (Math.floor(index / 10) - 1) / 4;
  const shade = index % 10;
  const value = [255, 165, 127, 76, 38][Math.floor(shade / 2)];
  const saturation = shade % 2 === 0 ? 1 : 0.5;
  const channels = [5, 3, 1].map((offset) => {
    const k = (offset + hue) % 6;
    return Math.floor(value * (1 - saturation * Math.max(0, Math.min(k, 4 - k, 1))));
  });
  return rgb((channels[0] << 16) + (channels[1] << 8) + channels[2]);
}

export function apply([a, b, c, d, e, f]: Matrix, p: Point): Point {
  return { x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f };
}

function compose([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix {
  return [a*g+c*h, b*g+d*h, a*i+c*j, b*i+d*j, a*k+c*l+e, b*k+d*l+f];
}

function position(p: Point, rotation = 0, sx = 1, sy = 1): Matrix {
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return [cos * sx, sin * sx, -sin * sy, cos * sy, p.x, p.y];
}

function plane(normal?: { x: number; y: number; z?: number }, elevation = 0): Matrix {
  if (!normal) return identity;
  const { x, y, z = 1 } = normal;
  const mag = Math.hypot(x, y, z);
  if (!mag) return identity;
  // AutoCAD arbitrary-axis algorithm, projected onto world XY.
  const nz = z / mag;
  const nx = x / mag;
  const ny = y / mag;
  const ax = Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64 ? nz : -ny;
  const ay = Math.abs(nx) < 1 / 64 && Math.abs(ny) < 1 / 64 ? 0 : nx;
  const length = Math.hypot(ax, ay);
  return [ax / length, ay / length, -nz * ay / length, nz * ax / length, nx * elevation, ny * elevation];
}

export function emptyBounds(): Bounds {
  return [Infinity, Infinity, -Infinity, -Infinity];
}

export function include(bounds: Bounds, x: number, y: number) {
  bounds[0] = Math.min(bounds[0], x);
  bounds[1] = Math.min(bounds[1], y);
  bounds[2] = Math.max(bounds[2], x);
  bounds[3] = Math.max(bounds[3], y);
}

export function union(bounds: Bounds, other: Bounds) {
  include(bounds, other[0], other[1]);
  include(bounds, other[2], other[3]);
}

function ellipse(center: Point, rx: number, ry: number, rotation: number, start: number, end: number, ccw = true) {
  if (![center.x, center.y, rx, ry, rotation, start, end].every(Number.isFinite)) return [];
  let sweep = end - start;
  if (Math.abs(sweep) >= turn - 1e-8) sweep = ccw ? turn : -turn;
  else if (ccw && sweep < 0) sweep += turn;
  else if (!ccw && sweep > 0) sweep -= turn;
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) * 16));
  const matrix = position(center, rotation, rx, ry);
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = start + sweep * (i / steps);
    return apply(matrix, { x: Math.cos(t), y: Math.sin(t) });
  });
}

function polyline(vertices: (Point & { bulge?: number })[], closed: boolean) {
  const path = vertices.slice(0, 1);
  for (let i = 0; i < vertices.length - (closed ? 0 : 1); i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const bulge = a.bulge ?? 0;
    if (Math.abs(bulge) > 1e-6) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const offset = (1 - bulge * bulge) / (4 * bulge);
      const center = { x: (a.x + b.x) / 2 - dy * offset, y: (a.y + b.y) / 2 + dx * offset };
      const start = Math.atan2(a.y - center.y, a.x - center.x);
      const radius = Math.hypot(a.x - center.x, a.y - center.y);
      path.push(...ellipse(center, radius, radius, 0, start, start + 4 * Math.atan(bulge), bulge > 0).slice(1, -1));
    }
    path.push(b);
  }
  return path;
}

function spline(points: Point[], knots: number[], degree: number, weights?: number[]) {
  if (degree < 1 || degree > 16 || points.length <= degree || knots.length !== points.length + degree + 1) return points;
  if (!Number.isFinite(knots[degree]) || knots[degree] >= knots[points.length]) return points;
  const result: Point[] = [];
  for (let span = degree; span < points.length; span++) {
    const lo = knots[span];
    const hi = knots[span + 1];
    if (hi <= lo) continue;
    for (let step = 0; step <= 8; step++) {
      const t = lo + (hi - lo) * step / 8;
      // De Boor evaluation in homogeneous coordinates for rational splines.
      const values = points.slice(span - degree, span + 1).map((p, offset) => {
        const weight = weights?.[span - degree + offset] ?? 1;
        return [p.x * weight, p.y * weight, weight];
      });
      for (let level = 1; level <= degree; level++) {
        for (let j = degree; j >= level; j--) {
          const k = span - degree + j;
          const divisor = knots[k + degree - level + 1] - knots[k];
          const fraction = divisor ? (t - knots[k]) / divisor : 0;
          values[j] = values[j - 1].map((v, m) => v + (values[j][m] - v) * fraction);
        }
      }
      const [x, y, w] = values[degree];
      if (w) result.push({ x: x / w, y: y / w });
    }
  }
  return result.length ? result : points;
}

function hatchLoop(path: DwgBoundaryPath): Point[] {
  if ('vertices' in path) return polyline(path.vertices, path.isClosed);
  return path.edges.flatMap((edge) => {
    if ('start' in edge) return [edge.start, edge.end];
    if ('radius' in edge) {
      return ellipse(edge.center, edge.radius, edge.radius, 0, edge.startAngle, edge.endAngle, edge.isCCW);
    }
    if ('end' in edge) {
      const major = Math.hypot(edge.end.x, edge.end.y);
      return ellipse(edge.center, major, major * edge.lengthOfMinorAxis, Math.atan2(edge.end.y, edge.end.x),
        edge.startAngle, edge.endAngle, edge.isCCW);
    }
    return spline(edge.controlPoints, edge.knots, edge.degree, edge.controlPoints.map((p) => p.weight ?? 1));
  });
}

function plainText(text: string) {
  return text.replace(/\\U\+([0-9a-f]{4})/gi, (_, value: string) => String.fromCharCode(parseInt(value, 16)))
    .replace(/%%d/gi, '°').replace(/%%p/gi, '±').replace(/%%c/gi, '⌀')
    .replace(/\\S([^;]*);/g, (_, fraction: string) => fraction.replace(/[#^]/g, '/'))
    .replace(/\\[ACcFfHhQqTtWw][^;]*;|\\[LlOoKk]|[{}]/g, '')
    .replace(/\\P/g, '\n').replace(/\\~/g, ' ');
}

type Container = { matrix: Matrix; layer: string; style: Style; depth: number };

export function makeDrawing(db: DwgDatabase, version: string, unknown: number, invalidMesh: number): Drawing {
  const layers = new Map(db.tables.LAYER.entries.map((layer) => [layer.name, {
    name: layer.name,
    color: layer.colorIndex >= 1 && layer.colorIndex <= 255 ? aci(layer.colorIndex) : rgb(layer.color),
    visible: !layer.off && !layer.frozen,
  }]));
  const blocks = new Map(db.tables.BLOCK_RECORD.entries.map((block) => [block.name.toUpperCase(), block]));
  const active = new Set<string>();
  const drawing: Drawing = {
    items: [], layers: [], bounds: emptyBounds(), skipped: Object.create(null),
    rendered: Object.create(null), units: db.header.INSUNITS ?? 0, version,
  };
  if (unknown) drawing.skipped.BILINMEYEN = unknown;
  if (invalidMesh) drawing.skipped.GECERSIZ_AG = invalidMesh;
  const skip = (type: string) => { drawing.skipped[type] = (drawing.skipped[type] ?? 0) + 1; };
  const count = (type: string) => { drawing.rendered[type] = (drawing.rendered[type] ?? 0) + 1; };
  let pointsRemaining = 750_000;
  let visitsRemaining = 200_000;
  let textRemaining = 500_000;
  const maxItems = 65_000;
  function hasBudget() {
    return visitsRemaining > 0 && pointsRemaining > 0 && drawing.items.length < maxItems;
  }
  const maxCurveInput = 8_000;

  function withinLimit(count: number) {
    if (count <= maxCurveInput) return true;
    skip('GEOMETRI_SINIRI');
    return false;
  }

  function visit(entity: DwgEntity, container: Container) {
    if (!hasBudget()) {
      skip('GEOMETRI_SINIRI');
      return;
    }
    visitsRemaining--;
    if (entity.isVisible === false || entity.isInPaperSpace) return;
    const layerName = !entity.layer || entity.layer === '0' ? container.layer : entity.layer;
    let layer = layers.get(layerName);
    if (!layer) {
      layer = { name: layerName, color: fixedColors[7], visible: true };
      layers.set(layerName, layer);
    }
    const index = entity.colorIndex;
    const color = entity.color != null ? rgb(entity.color) : index === 0 ? container.style.color
      : index == null || Math.abs(index) >= 256 ? layer.color : aci(Math.abs(index));
    const style = { layers: container.style.layers.includes(layerName) ? container.style.layers
      : [...container.style.layers, layerName], color };
    const matrix = container.matrix;
    const before = drawing.items.length;
    function plot(paths: Point[][], closed = false, kind: 'stroke' | 'fill' = 'stroke', transform = matrix) {
      const bounds = emptyBounds();
      const packed: number[][] = [];
      for (const path of paths) {
        if (path.length > pointsRemaining) {
          skip('GEOMETRI_SINIRI');
          return;
        }
        const coordinates: number[] = [];
        for (const point of path) {
          const p = apply(transform, point);
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
          include(bounds, p.x, p.y);
          coordinates.push(p.x, p.y);
        }
        if (coordinates.length < 4) continue;
        packed.push(coordinates);
        pointsRemaining -= coordinates.length / 2;
      }
      if (!packed.length) return;
      drawing.items.push({ ...style, kind, paths: packed, closed, bounds });
    }
    function block(name: string, transform: (base: Point, row: number, col: number) => Matrix, rows = 1, cols = 1) {
      const key = name?.toUpperCase();
      const record = blocks.get(key);
      if (!record || active.has(key) || container.depth >= 24) {
        skip(entity.type);
        return false;
      }
      if (!record.entities.length) return true;
      active.add(key);
      for (let row = 0; row < rows && hasBudget(); row++) {
        for (let col = 0; col < cols && hasBudget(); col++) {
          const local = compose(matrix, transform(record.basePoint ?? origin, row, col));
          const child = { matrix: local, layer: layerName, style, depth: container.depth + 1 };
          for (const member of record.entities) {
            if (!hasBudget()) break;
            visit(member, child);
          }
        }
      }
      active.delete(key);
      if (!hasBudget()) skip('GEOMETRI_SINIRI');
      return true;
    }
    const ent = entity as Supported;
    switch (ent.type) {
      case 'LINE':
        plot([[ent.startPoint, ent.endPoint]]);
        break;
      case 'LWPOLYLINE':
      case 'POLYLINE2D':
      case 'POLYLINE3D': {
        if (ent.flag & (ent.type === 'LWPOLYLINE' ? 0 : 80)) { skip(ent.type); return; }
        if (!withinLimit(ent.vertices.length)) break;
        const closed = !!(ent.flag & 1);
        const local = ent.type === 'POLYLINE3D' ? matrix
          : compose(matrix, plane(ent.extrusionDirection, ent.elevation));
        plot([polyline(ent.vertices, closed)], closed, 'stroke', local);
        break;
      }
      case 'CIRCLE':
      case 'ARC': {
        const circle = ent.type === 'CIRCLE';
        const local = compose(matrix, plane(ent.extrusionDirection, ent.center.z));
        plot([ellipse(ent.center, ent.radius, ent.radius, 0, circle ? 0 : ent.startAngle,
          circle ? turn : ent.endAngle)], circle, 'stroke', local);
        break;
      }
      case 'ELLIPSE': {
        const axis = ent.majorAxisEndPoint;
        const radius = Math.hypot(axis.x, axis.y, axis.z);
        const normal = ent.extrusionDirection ?? { x: 0, y: 0, z: 1 };
        const minor = { x: (normal.y * axis.z - normal.z * axis.y) * ent.axisRatio,
          y: (normal.z * axis.x - normal.x * axis.z) * ent.axisRatio };
        if (!radius) break;
        const basis: Matrix = [axis.x, axis.y, minor.x, minor.y, ent.center.x, ent.center.y];
        plot([ellipse(origin, 1, 1, 0, ent.startAngle, ent.endAngle)], false, 'stroke', compose(matrix, basis));
        break;
      }
      case 'SPLINE': {
        const control = ent.controlPoints ?? [];
        if (!withinLimit(Math.max(control.length, ent.fitPoints?.length ?? 0))) break;
        plot([control.length ? spline(control, ent.knots ?? [], ent.degree, ent.weights) : ent.fitPoints ?? []],
          !!(ent.flag & 1));
        break;
      }
      case 'HATCH': {
        let inputs = 0;
        for (const path of ent.boundaryPaths) {
          inputs += 'vertices' in path ? path.vertices.length : path.edges.reduce((sum, edge) =>
            sum + ('controlPoints' in edge ? edge.controlPoints.length : 1), 0);
          if (inputs > maxCurveInput) break;
        }
        if (!withinLimit(inputs)) break;
        plot(ent.boundaryPaths.map(hatchLoop), true, ent.solidFill ? 'fill' : 'stroke',
          compose(matrix, plane(ent.extrusionDirection, ent.offsetVector?.z)));
        break;
      }
      case 'SOLID':
      case 'TRACE':
        plot([[ent.corner1, ent.corner2, ent.corner4 ?? ent.corner3, ent.corner3]], true, 'fill',
          compose(matrix, plane(ent.extrusionDirection)));
        break;
      case 'INSERT': {
        const location = ent.insertionPoint;
        const local = compose(plane(ent.extrusionDirection, location.z), position(location, ent.rotation));
        if (!block(ent.name, (base, row, col) => compose(local, [
          ent.xScale, 0, 0, ent.yScale, col * ent.columnSpacing - base.x * ent.xScale,
          row * ent.rowSpacing - base.y * ent.yScale,
        ]), Math.min(1024, ent.rowCount || 1), Math.min(1024, ent.columnCount || 1))) return;
        for (const attribute of ent.attribs ?? []) {
          visit(attribute, { ...container, layer: layerName, style });
        }
        break;
      }
      case 'DIMENSION':
        if (!block(ent.name, () => plane(ent.extrusionDirection))) return;
        break;
      case 'TEXT':
      case 'ATTRIB':
      case 'MTEXT': {
        if (ent.type === 'ATTRIB' && ent.flags & 1) break;
        const label = ent.type === 'ATTRIB' ? { ...ent.text, type: 'TEXT' as const } : ent;
        const mtext = label.type === 'MTEXT';
        if (!label.text || !label.textHeight) break;
        if (label.text.length > Math.min(8_000, textRemaining)) {
          skip('GEOMETRI_SINIRI');
          break;
        }
        textRemaining -= label.text.length;
        const attachment = mtext ? (label.attachmentPoint || 1) - 1 : 0;
        const alignment = mtext ? attachment % 3 : label.halign;
        const baseline = mtext ? (['top', 'middle', 'bottom'] as const)[Math.floor(attachment / 3)]
          : (['alphabetic', 'bottom', 'middle', 'top'] as const)[label.valign];
        const align: Label['align'] = alignment === 1 || alignment === 4 ? 'center' : alignment === 2 ? 'right' : 'left';
        const at = mtext ? label.insertionPoint : (label.halign || label.valign) && label.endPoint ? label.endPoint : label.startPoint;
        if (!at) break;
        const projected = mtext ? matrix : compose(matrix, plane(label.extrusionDirection, label.elevation));
        const transform = compose(projected, position(at, label.rotation || 0, mtext ? 1 : label.xScale || 1));
        const lines = plainText(label.text).split(/\r?\n/);
        const height = Math.abs(label.textHeight);
        const width = Math.max(1, ...lines.map((line) => line.length)) * height * 0.65;
        const offset = align === 'center' ? -width / 2 : align === 'right' ? -width : 0;
        const bounds = emptyBounds();
        for (const x of [offset, offset + width]) {
          for (const y of [-height * lines.length, height]) {
            const point = apply(transform, { x, y });
            include(bounds, point.x, point.y);
          }
        }
        if (bounds.every(Number.isFinite)) {
          drawing.items.push({ ...style, kind: 'text', lines, transform, width, height, align,
            baseline: baseline ?? 'alphabetic', bounds });
        }
        break;
      }
      case 'ATTDEF':
        // Instance attributes supplied by INSERT replace template placeholders.
        return;
      default:
        skip(entity.type);
        return;
    }
    if (drawing.items.length > before) count(entity.type);
  }

  const model: Container = { matrix: identity, layer: '0', style: { color: fixedColors[7], layers: [] }, depth: 0 };
  for (const entity of db.entities) {
    if (!hasBudget()) {
      skip('GEOMETRI_SINIRI');
      break;
    }
    visit(entity, model);
  }
  for (const item of drawing.items) union(drawing.bounds, item.bounds);
  const usedLayers = new Set<string>();
  for (const item of drawing.items) for (const layer of item.layers) usedLayers.add(layer);
  drawing.layers = [...usedLayers].map((name) => layers.get(name)!).sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }));
  return drawing;
}

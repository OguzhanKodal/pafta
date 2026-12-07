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
import type { Bounds, Drawing, Matrix, Point } from './protocol';
import { GeometryWriter, emptyBounds, include } from './packed';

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

type Container = { matrix: Matrix; layer: string; layerSet: number; color: string; depth: number };

export type Stream = (drawing: Drawing, layers: () => Drawing['layers'], progress: number) => void;

function headerExtents(db: DwgDatabase): Bounds | undefined {
  const min = db.header.EXTMIN;
  const max = db.header.EXTMAX;
  if (!min || !max) return undefined;
  const bounds: Bounds = [min.x, min.y, max.x, max.y];
  const span = Math.max(bounds[2] - bounds[0], bounds[3] - bounds[1]);
  // AutoCAD writes ±1e20 when extents were never computed.
  return bounds.every((v) => Number.isFinite(v) && Math.abs(v) < 1e15) && span > 0 ? bounds : undefined;
}

/**
 * Normalizes model space into packed chunks. With `stream`, partial geometry is handed out every few
 * hundred milliseconds (the callback takes ownership of `drawing.chunks` and may empty it).
 */
export function makeDrawing(db: DwgDatabase, version: string, unknown: number, invalidMesh: number,
  stream?: Stream): Drawing {
  const layers = new Map(db.tables.LAYER.entries.map((layer) => [layer.name, {
    name: layer.name,
    color: layer.colorIndex >= 1 && layer.colorIndex <= 255 ? aci(layer.colorIndex) : rgb(layer.color),
    visible: !layer.off && !layer.frozen,
  }]));
  const blocks = new Map(db.tables.BLOCK_RECORD.entries.map((block) => [block.name.toUpperCase(), block]));
  const active = new Set<string>();
  const drawing: Drawing = {
    chunks: [], itemCount: 0, layers: [], layerSets: [{ names: [], bounds: emptyBounds() }],
    styles: [], strings: [], bounds: emptyBounds(), skipped: Object.create(null),
    rendered: Object.create(null), units: db.header.INSUNITS ?? 0, version, extents: headerExtents(db),
  };
  if (unknown) drawing.skipped.BILINMEYEN = unknown;
  if (invalidMesh) drawing.skipped.GECERSIZ_AG = invalidMesh;
  const skip = (type: string) => { drawing.skipped[type] = (drawing.skipped[type] ?? 0) + 1; };
  const count = (type: string) => { drawing.rendered[type] = (drawing.rendered[type] ?? 0) + 1; };
  const writer = new GeometryWriter(drawing);
  const styleIds = new Map<string, number>();
  const layerSets = new Map<string, number>();
  const childSets = new Map<number, Map<string, number>>();
  const indexedColors = Array.from({ length: 256 }, (_, index) => aci(index));
  let pointsRemaining = 7_500_000;
  let visitsRemaining = 2_000_000;
  let textRemaining = 4_000_000;
  const maxItems = 800_000;

  function childSet(parent: number, layer: string) {
    let children = childSets.get(parent);
    if (!children) childSets.set(parent, children = new Map());
    const cached = children.get(layer);
    if (cached !== undefined) return cached;
    const inherited = drawing.layerSets[parent].names;
    if (inherited.includes(layer)) {
      children.set(layer, parent);
      return parent;
    }
    const names = [...inherited, layer].sort();
    const key = JSON.stringify(names);
    let id = layerSets.get(key);
    if (id === undefined) {
      id = drawing.layerSets.length;
      drawing.layerSets.push({ names, bounds: emptyBounds() });
      layerSets.set(key, id);
    }
    children.set(layer, id);
    return id;
  }

  function styleId(layerSet: number, color: string) {
    const key = layerSet + color;
    let id = styleIds.get(key);
    if (id === undefined) {
      id = drawing.styles.length;
      drawing.styles.push({ layerSet, color });
      styleIds.set(key, id);
    }
    return id;
  }
  function hasBudget() {
    return visitsRemaining > 0 && pointsRemaining > 0 && drawing.itemCount < maxItems;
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
    const color = entity.color != null ? rgb(entity.color) : index === 0 ? container.color
      : index == null || !indexedColors[Math.abs(index)] ? layer.color : indexedColors[Math.abs(index)];
    const layerSet = childSet(container.layerSet, layerName);
    const matrix = container.matrix;
    const before = drawing.itemCount;
    function plot(paths: Point[][], closed = false, kind: 'stroke' | 'fill' = 'stroke', transform = matrix) {
      let size = 0;
      for (const path of paths) size += path.length;
      if (size > pointsRemaining) {
        skip('GEOMETRI_SINIRI');
        return;
      }
      pointsRemaining -= writer.plot(styleId(layerSet, color), paths, closed, kind === 'fill', transform);
    }
    function block(name: string, transform: (base: Point, row: number, col: number) => Matrix, rows = 1, cols = 1) {
      const key = name?.toUpperCase();
      const record = blocks.get(key);
      if (!record || active.has(key) || container.depth >= 24) {
        skip(entity.type);
        return false;
      }
      const members = record.entities;
      if (!members.length) return true;
      active.add(key);
      for (let row = 0; row < rows && hasBudget(); row++) {
        for (let col = 0; col < cols && hasBudget(); col++) {
          const local = compose(matrix, transform(record.basePoint ?? origin, row, col));
          const child = { matrix: local, layer: layerName, layerSet, color, depth: container.depth + 1 };
          for (const member of members) {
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
          visit(attribute, { ...container, layer: layerName, layerSet, color });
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
        const baseline = mtext ? ([3, 2, 1][Math.floor(attachment / 3)] ?? 0)
          : label.valign >= 1 && label.valign <= 3 ? label.valign : 0;
        const align = alignment === 1 || alignment === 4 ? 1 : alignment === 2 ? 2 : 0;
        const at = mtext ? label.insertionPoint : (label.halign || label.valign) && label.endPoint ? label.endPoint : label.startPoint;
        if (!at) break;
        const projected = mtext ? matrix : compose(matrix, plane(label.extrusionDirection, label.elevation));
        const transform = compose(projected, position(at, label.rotation || 0, mtext ? 1 : label.xScale || 1));
        const content = plainText(label.text);
        const lines = content.split(/\r?\n/);
        const height = Math.abs(label.textHeight);
        const width = Math.max(1, ...lines.map((line) => line.length)) * height * 0.65;
        const offset = align === 1 ? -width / 2 : align === 2 ? -width : 0;
        const bounds = emptyBounds();
        for (const x of [offset, offset + width]) {
          for (const y of [-height * lines.length, height]) {
            const point = apply(transform, { x, y });
            include(bounds, point.x, point.y);
          }
        }
        if (bounds.every(Number.isFinite)) {
          writer.label(styleId(layerSet, color), content, lines, transform, height, align, baseline, bounds);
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
    if (drawing.itemCount > before) count(entity.type);
  }

  const model: Container = { matrix: identity, layer: '0', color: fixedColors[7], layerSet: 0, depth: 0 };
  const usedLayers = () => [...writer.usedLayers].map((name) => layers.get(name)!)
    .sort((a, b) => a.name.localeCompare(b.name, 'tr', { numeric: true }));
  const total = db.entities.length;
  let next = performance.now() + 600;
  for (let i = 0; i < total; i++) {
    if (!hasBudget()) {
      skip('GEOMETRI_SINIRI');
      break;
    }
    visit(db.entities[i], model);
    if (stream && performance.now() >= next) {
      writer.flushPending();
      if (drawing.chunks.length) stream(drawing, usedLayers, (i + 1) / total);
      next = performance.now() + 400;
    }
  }
  writer.finish();
  drawing.layers = usedLayers();
  return drawing;
}

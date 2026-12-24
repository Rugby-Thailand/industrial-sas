/** Paints with the graphics card: one draw call for all boxes. */
import { turned } from "../../../../convex/model/storageMap/shape";
import { BOX_BYTES, COLOUR_BYTE, FIELDS, PAINT, type Plate } from "./boxes";
import { facesOf, triangles } from "./geometry";
import type { BoxRange, MapModel } from "./model";
import {
  FLAT_TINT,
  type GlassBox,
  type Painter,
  type Picture,
} from "./painter";
import type { Rgb } from "./palette";
import { FRAGMENT, VERTEX } from "./shaders";

const UNIFORMS = [
  "matrix",
  "rise",
  "shadow",
  "allFaces",
  "selected",
  "hovered",
  "eye",
  "depth",
  "dark",
  "tint",
  "inkColour",
  "floorColour",
  "padColour",
  "pickColour",
  "gridColour",
  "hatchColour",
  "woodColour",
  "holdColour",
] as const;

/** Each face: its normal, then its four corners. */
const FACES = {
  top: [
    [0, 0, 1],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
  ],
  bottom: [
    [0, 0, -1],
    [0, 1, 0],
    [1, 1, 0],
    [1, 0, 0],
    [0, 0, 0],
  ],
  east: [
    [1, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [1, 1, 1],
    [1, 0, 1],
  ],
  west: [
    [-1, 0, 0],
    [0, 1, 0],
    [0, 0, 0],
    [0, 0, 1],
    [0, 1, 1],
  ],
  south: [
    [0, 1, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 1, 1],
    [1, 1, 1],
  ],
  north: [
    [0, -1, 0],
    [0, 0, 0],
    [1, 0, 0],
    [1, 0, 1],
    [0, 0, 1],
  ],
} as const;
const vertices = (faces: readonly (readonly (readonly number[])[])[]) =>
  new Float32Array(
    faces.flatMap(([normal, a, b, c, d]) =>
      [a, b, c, a, c, d].flatMap((corner) => [...corner!, ...normal!]),
    ),
  );
const VERTEX_BYTES = 24;
const THREE_FACES = 18;
const ALL_FACES = 36;

/** A plate as triangles. The box fields carry its corner and normal. */
function plateVertices(plate: Plate) {
  const { ring, holes, bottom, top } = plate;
  const out: number[][] = triangles(ring, holes).map(([x, y]) => [
    x,
    y,
    top,
    0,
    0,
    1,
  ]);
  if (top - bottom > 0.03)
    for (const edge of [ring, ...holes.map((hole) => [...hole].reverse())])
      for (const { from, to, nx, ny } of facesOf(edge)) {
        const corner = (at: typeof from, z: number) => [
          at[0],
          at[1],
          z,
          nx,
          ny,
          0,
        ];
        out.push(
          corner(from, bottom),
          corner(to, bottom),
          corner(to, top),
          corner(from, bottom),
          corner(to, top),
          corner(from, top),
        );
      }
  return out;
}

function compile(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    // It goes with the program.
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    const why = gl.getProgramInfoLog(program);
    // Its memory is needed for painting without it.
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    throw new Error(`The map could not be drawn: ${why}`);
  }
  return program;
}

/**
 * Null when this browser or computer has no WebGL 2. Throws when it has it but
 * cannot build the shader: then the canvas is spent and needs a new one.
 */
export function createWebglPainter(canvas: HTMLCanvasElement): Painter | null {
  const context = canvas.getContext("webgl2", {
    // On a sharp screen the edges are fine without it.
    antialias: devicePixelRatio < 1.8,
    stencil: true,
    alpha: false,
  });
  if (!context) return null;
  const gl = context;
  const program = compile(gl);
  const uniform = Object.fromEntries(
    UNIFORMS.map((name) => [name, gl.getUniformLocation(program, name)]),
  ) as Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>;

  const buffers = {
    near: gl.createBuffer(),
    cube: gl.createBuffer(),
    boxes: gl.createBuffer(),
    dims: gl.createBuffer(),
    glass: gl.createBuffer(),
    plates: gl.createBuffer(),
  };
  const fill = (buffer: WebGLBuffer, data: Float32Array, usage: number) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
  };
  // The shader moves these two sides to where the camera is.
  fill(
    buffers.near,
    vertices([FACES.top, FACES.east, FACES.south]),
    gl.STATIC_DRAW,
  );
  fill(buffers.cube, vertices(Object.values(FACES)), gl.STATIC_DRAW);

  const attribute = (
    at: number,
    size: number,
    type: number,
    stride: number,
    offset: number,
    perBox: boolean,
  ) => {
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, type, type !== gl.FLOAT, stride, offset);
    if (perBox) gl.vertexAttribDivisor(at, 1);
  };
  const boxArray = (corners: WebGLBuffer, boxes: WebGLBuffer) => {
    const array = gl.createVertexArray();
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, corners);
    attribute(0, 3, gl.FLOAT, VERTEX_BYTES, 0, false);
    attribute(1, 3, gl.FLOAT, VERTEX_BYTES, 12, false);
    gl.bindBuffer(gl.ARRAY_BUFFER, boxes);
    attribute(2, 3, gl.FLOAT, BOX_BYTES, 0, true);
    attribute(3, 3, gl.FLOAT, BOX_BYTES, 12, true);
    attribute(4, 4, gl.FLOAT, BOX_BYTES, 24, true);
    attribute(5, 4, gl.UNSIGNED_BYTE, BOX_BYTES, COLOUR_BYTE, true);
    return array;
  };
  const arrays = {
    boxes: boxArray(buffers.near, buffers.boxes),
    glass: boxArray(buffers.cube, buffers.glass),
    plates: gl.createVertexArray(),
  };
  gl.bindVertexArray(arrays.boxes);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.dims);
  attribute(6, 1, gl.UNSIGNED_BYTE, 1, 0, true);
  gl.bindVertexArray(arrays.plates);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffers.plates);
  attribute(0, 3, gl.FLOAT, BOX_BYTES, 0, false);
  attribute(1, 3, gl.FLOAT, BOX_BYTES, 12, false);
  attribute(4, 4, gl.FLOAT, BOX_BYTES, 24, false);
  attribute(5, 4, gl.UNSIGNED_BYTE, BOX_BYTES, COLOUR_BYTE, false);
  gl.bindVertexArray(null);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);

  /** Boxes that fit in the buffer on the card. */
  let space = 0;
  let plateCorners = 0;

  function loadPlates(plates: readonly Plate[]) {
    const all = plates.map((plate) => ({
      plate,
      corners: plateVertices(plate),
    }));
    plateCorners = all.reduce((sum, { corners }) => sum + corners.length, 0);
    if (!plateCorners) return;
    const data = new Float32Array(plateCorners * FIELDS);
    const bytes = new Uint8Array(data.buffer);
    let i = 0;
    for (const { plate, corners } of all)
      for (const corner of corners) {
        data.set([...corner, -1, 0, plate.paint, plate.ground], i * FIELDS);
        bytes.set(plate.colour, i * BOX_BYTES + COLOUR_BYTE);
        i++;
      }
    fill(buffers.plates, data, gl.STATIC_DRAW);
  }

  function loadBoxes({ boxes }: MapModel) {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.boxes);
    if (boxes.count > space) {
      space = Math.ceil(boxes.count * 1.25) + 64;
      gl.bufferData(gl.ARRAY_BUFFER, space * BOX_BYTES, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(
      gl.ARRAY_BUFFER,
      0,
      boxes.data.subarray(0, boxes.count * FIELDS),
    );
  }

  function paintGlass(glass: readonly GlassBox[], depth: number) {
    const data = new Float32Array(glass.length * FIELDS);
    glass.forEach(({ box, turn }, i) => {
      const [x0, y0, z0, x1, y1, z1] = box;
      data.set(
        [
          ...turned(turn, x0, y0),
          z0,
          x1 - x0,
          y1 - y0,
          z1 - z0,
          -1,
          turn?.a ?? 0,
          PAINT.glass,
          z0,
        ],
        i * FIELDS,
      );
    });
    fill(buffers.glass, data, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(arrays.glass);
    gl.vertexAttrib1f(6, 0);
    gl.uniform1f(uniform.allFaces, 1);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    if (depth < 0.5) gl.disable(gl.DEPTH_TEST);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, ALL_FACES, glass.length);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
  }

  /** Where shadows overlap they do not get darker. */
  function paintShadows(count: number) {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.enable(gl.STENCIL_TEST);
    gl.stencilFunc(gl.EQUAL, 0, 255);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    gl.uniform1f(uniform.shadow, 1);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, THREE_FACES, count);
    gl.uniform1f(uniform.shadow, 0);
    gl.disable(gl.STENCIL_TEST);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }

  return {
    software: false,
    load(model) {
      loadPlates(model.plates);
      loadBoxes(model);
    },
    patch(model, ranges: readonly BoxRange[]) {
      const { boxes } = model;
      if (boxes.count > space) return loadBoxes(model);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.boxes);
      for (const [first, size] of ranges)
        if (size)
          gl.bufferSubData(
            gl.ARRAY_BUFFER,
            first * BOX_BYTES,
            boxes.data.subarray(first * FIELDS, (first + size) * FIELDS),
          );
    },
    dim({ dims, boxes }) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.dims);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        dims.subarray(0, boxes.count),
        gl.DYNAMIC_DRAW,
      );
    },
    paint({ model, lens, selected, hovered, glass, rough }: Picture) {
      const { surface, dark } = model.view.palette;
      const share = (colour: Rgb): [number, number, number] => [
        colour[0] / 255,
        colour[1] / 255,
        colour[2] / 255,
      ];
      const { count } = model.boxes;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(...share(surface.background), 1);
      gl.clearStencil(0);
      gl.clear(
        gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT,
      );
      gl.useProgram(program);
      gl.uniformMatrix4fv(uniform.matrix, false, lens.matrix);
      gl.uniform2f(uniform.eye, lens.eye[0], lens.eye[1]);
      const { mode } = model.view;
      const numbers = {
        rise: lens.rise,
        depth: lens.depth,
        tint: mode === "stock" ? FLAT_TINT.stock : FLAT_TINT.tinted,
        dark: dark ? 1 : 0,
        // Boxes of the building itself carry -1.
        selected: selected < 0 ? -5 : selected,
        hovered: hovered < 0 ? -5 : hovered,
        shadow: 0,
      };
      for (const [name, value] of Object.entries(numbers))
        gl.uniform1f(uniform[name as keyof typeof numbers], value);
      const colours = {
        inkColour: surface.ink,
        floorColour: surface.floor,
        padColour: surface.pad,
        pickColour: surface.pick,
        gridColour: surface.grid,
        hatchColour: surface.hatch,
        woodColour: surface.wood,
        holdColour: surface.hold,
      };
      for (const [name, colour] of Object.entries(colours))
        gl.uniform3fv(uniform[name as keyof typeof colours], share(colour));
      gl.disable(gl.BLEND);
      if (plateCorners) {
        gl.bindVertexArray(arrays.plates);
        // A plate is one box of a metre, already in its place.
        gl.vertexAttrib3f(2, 0, 0, 0);
        gl.vertexAttrib3f(3, 1, 1, 1);
        gl.vertexAttrib1f(6, 0);
        gl.uniform1f(uniform.allFaces, 1);
        gl.drawArrays(gl.TRIANGLES, 0, plateCorners);
      }
      gl.uniform1f(uniform.allFaces, 0);
      gl.bindVertexArray(arrays.boxes);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, THREE_FACES, count);
      if (lens.depth > 0.05 && !rough) paintShadows(count);
      if (glass.length) paintGlass(glass, lens.depth);
      gl.bindVertexArray(null);
    },
    dispose() {
      for (const buffer of Object.values(buffers)) gl.deleteBuffer(buffer);
      for (const array of Object.values(arrays)) gl.deleteVertexArray(array);
      gl.deleteProgram(program);
    },
  };
}

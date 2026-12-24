/**
 * One program draws every box, its shadow and the odd-shaped floors.
 */
import { PAINT } from "./boxes";
import { SHADE, WOOD } from "./painter";

export const VERTEX = `#version 300 es
layout(location=0) in vec3 corner;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 boxAt;
layout(location=3) in vec3 boxSize;
layout(location=4) in vec4 boxMeta; // place, angle, paint, ground
layout(location=5) in vec4 boxColour; // alpha: strength of the edges
layout(location=6) in float boxDim;
uniform mat4 matrix;
uniform float rise, shadow, allFaces, selected, hovered;
uniform vec2 eye;
out vec3 local;
out vec2 world;
flat out vec3 size, face;
flat out vec2 facing;
flat out vec4 colour;
flat out float paint, dim, hot;
const vec2 LIGHT = vec2(.34, .22);

void main() {
  vec3 q = corner, m = normal;
  float ca = cos(boxMeta.y), sa = sin(boxMeta.y);
  mat2 back = mat2(ca, -sa, sa, ca), turn = mat2(ca, sa, -sa, ca);
  if (allFaces < .5) {
    // Three faces are enough: the top, and the two sides towards the camera.
    vec2 to = shadow > .5 ? back * LIGHT : back * (eye - boxAt.xy) - boxSize.xy * .5;
    float fx = to.x > 0. ? 1. : 0., fy = to.y > 0. ? 1. : 0.;
    if (normal.x > .5) { q.x = fx; m.x = fx * 2. - 1.; }
    if (normal.y > .5) { q.y = fy; m.y = fy * 2. - 1.; }
  }
  vec3 at = boxAt + vec3(turn * (q.xy * boxSize.xy), q.z * boxSize.z);
  facing = turn * m.xy;
  local = q * boxSize;
  size = boxSize;
  face = m;
  colour = boxColour;
  paint = boxMeta.z;
  dim = boxDim;
  world = at.xy;
  hot = boxMeta.x >= 0. && boxMeta.x == selected ? 3.
      : boxMeta.x >= 0. && boxMeta.x == hovered ? 2. : 0.;
  if (shadow > .5) {
    // Laid flat on the floor, away from the light. Pads and floors cast none.
    at.xy += LIGHT * max(0., at.z - boxMeta.w);
    at.z = boxMeta.w + .07;
    if (paint < ${PAINT.fixture}. - .5 || paint > ${PAINT.striped}. + .5) at = vec3(0.);
  }
  gl_Position = matrix * vec4(at.xy, at.z * rise, 1.);
}`;

export const FRAGMENT = `#version 300 es
precision highp float;
in vec3 local;
in vec2 world;
flat in vec3 size, face;
flat in vec2 facing;
flat in vec4 colour;
flat in float paint, dim, hot;
uniform float shadow, depth, dark, tint;
uniform vec3 inkColour, floorColour, padColour, pickColour, gridColour, hatchColour, woodColour, holdColour;
out vec4 result;

/** A line along both ends of a side, thinner when the box is far away. */
float edge(float at, float length) {
  float f = fwidth(at) + 1e-6;
  return (1. - smoothstep(.5, 1.5, min(at, length - at) / f)) * smoothstep(3., 9., length / f);
}

void main() {
  if (shadow > .5) {
    result = vec4(0., 0., 0., mix(.13, .34, dark) * depth * (dim > .75 ? .25 : 1.));
    return;
  }
  vec3 a = abs(face), c = colour.rgb;
  float line = a.z > .5 ? max(edge(local.x, size.x), edge(local.y, size.y))
             : a.x > .5 ? max(edge(local.y, size.y), edge(local.z, size.z))
             : max(edge(local.x, size.x), edge(local.z, size.z));
  if (paint == ${PAINT.glass}.) {
    float alpha = max(line * .95, .13);
    result = vec4(pickColour * alpha, alpha);
    return;
  }
  if (paint == ${PAINT.floor}. && face.z > .5) {
    // A line every metre.
    vec2 f = fwidth(world);
    vec2 q = abs(fract(world - .5) - .5) / f;
    float grid = 1. - smoothstep(.4, 1.3, min(q.x, q.y));
    c = mix(c, gridColour, grid * smoothstep(8., 26., 1. / max(f.x, f.y)));
  }
  if (paint == ${PAINT.hatched}.) {
    float s = (local.x + local.y + local.z) * 2.4, f = fwidth(s);
    float stripe = smoothstep(.5 - f, .5, abs(fract(s) - .5) * 2.);
    c = mix(c, hatchColour, stripe * .42 * (1. - smoothstep(.25, .6, f)));
  }
  bool goods = paint > ${PAINT.goods}. - .5 && paint < ${PAINT.striped}. + .5;
  if (paint == ${PAINT.striped}.) {
    float s = (local.x + local.y + local.z) * 2.6, f = fwidth(s);
    c = mix(c, holdColour, smoothstep(.5 - f, .5 + f, abs(fract(s) - .5) * 2.) * (1. - smoothstep(.35, .8, f) * .4));
  }
  if (goods || paint == ${PAINT.tintedPad}.) c = mix(mix(padColour, c, tint), c, depth);
  if ((paint == ${PAINT.pallet}. || paint == ${PAINT.striped}.) && a.z < .5) {
    float f = fwidth(local.z) + 1e-6;
    c = mix(woodColour, c, smoothstep(${WOOD} - f, ${WOOD} + f, local.z));
    line = max(line, (1. - smoothstep(.4, 1.4, abs(local.z - ${WOOD}) / f)) * .7 * smoothstep(3., 9., size.z / f));
  }
  float light = face.z > .5 ? 1.
    : facing.x * facing.x * (facing.x > 0. ? ${SHADE.east} : ${SHADE.west}) + facing.y * facing.y * (facing.y > 0. ? ${SHADE.south} : ${SHADE.north});
  c *= mix(1., light, paint == ${PAINT.floor}. ? 1. : .92);
  c = mix(c, goods ? c * .42 : inkColour, line * colour.a * (goods ? mix(.45, 1.5, depth) : 1.));
  bool dimmed = dim > .75, picked = dim > .25 && dim <= .75;
  if (dimmed) c = mix(c, floorColour, .86);
  if (picked) c = mix(c, pickColour * light, .8 + line * .2);
  else if (hot > 2.5) c = mix(c, pickColour, goods ? line * .55 : .3 + line * .6);
  else if (hot > 1.5) c = mix(c, pickColour, .2 + line * .6);
  result = vec4(c, 1.);
}`;

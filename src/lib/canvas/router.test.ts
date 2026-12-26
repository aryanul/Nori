import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanvasNode, Connection } from "@/types/canvas";
import { routeConnections, type Point } from "./router";

const node = (id: string, x: number, y: number, width = 240, height = 100): CanvasNode => ({
  id, kind: "card", x, y, width, height,
});
const table = <T extends { id: string }>(list: T[]) =>
  Object.fromEntries(list.map((n) => [n.id, n])) as Record<string, T>;
const link = (from: string, to: string): Connection => ({
  id: `${from}>${to}`, fromNodeId: from, toNodeId: to,
});

function crossings(path: Point[], nodes: CanvasNode[]) {
  return nodes.filter((n) =>
    path.some((p, i) => {
      if (i === 0) return false;
      const q = path[i - 1];
      return (
        Math.max(p.x, q.x) > n.x + 1 && Math.min(p.x, q.x) < n.x + n.width - 1 &&
        Math.max(p.y, q.y) > n.y + 1 && Math.min(p.y, q.y) < n.y + n.height - 1
      );
    }),
  );
}

test("arrows never cut through an item, however tangled the links", () => {
  const nodes: CanvasNode[] = [];
  for (let i = 0; i < 30; i++) {
    nodes.push(node(`n${i}`, (i % 6) * 290 + (i % 3) * 7, Math.floor(i / 6) * 170 + (i % 4) * 9));
  }
  const links = nodes.flatMap((n, i) => [
    link(n.id, `n${(i * 7 + 3) % 30}`),
    link(n.id, `n${(i * 11 + 5) % 30}`),
  ]);
  const routes = routeConnections(table(nodes), table(links));
  for (const [id, path] of routes) {
    assert.deepEqual(crossings(path, nodes).map((n) => n.id), [], id);
    path.slice(1).forEach((p, i) => assert(p.x === path[i].x || p.y === path[i].y));
  }
});

test("a plain step is one straight line, and a two-way pair runs apart", () => {
  const nodes = table([node("a", 0, 0), node("b", 10, 200), node("c", 0, 400)]);
  const routes = routeConnections(nodes, table([link("a", "b"), link("b", "c"), link("c", "b")]));
  assert.equal(routes.get("a>b")!.length, 2);
  const [down, up] = [routes.get("b>c")!, routes.get("c>b")!];
  assert.equal(down.length, 2);
  assert.equal(up.length, 2);
  assert(Math.abs(down[0].x - up[0].x) > 20);
});

test("overlapping and nested items still get an arrow", () => {
  const nodes = table([
    node("a", 0, 0), node("b", 50, 20), node("on", 300, 0), node("c", 600, 0),
    { ...node("f", -50, -50, 1200, 600), kind: "frame" as const },
  ]);
  const routes = routeConnections(nodes, table([link("a", "b"), link("a", "f"), link("a", "c")]));
  assert.equal(routes.size, 3);
  assert.deepEqual(crossings(routes.get("a>c")!, [nodes.on]), []);
});

test("arrows out of one item branch at the same height, without kinks", () => {
  const nodes = table([
    node("a", 300, 0), node("l", 0, 200), node("m", 300, 200), node("r", 600, 200),
    node("far", 700, 4),
  ]);
  const routes = routeConnections(
    nodes,
    table([link("a", "l"), link("a", "m"), link("a", "r"), link("a", "far")]),
  );
  assert.equal(routes.get("a>l")![1].y, routes.get("a>r")![1].y);
  assert.equal(routes.get("a>far")!.length, 2);
});

test("tightly stacked items get a straight arrow, both ways", () => {
  const nodes = table([node("a", 0, 0), node("b", 0, 116), node("c", 256, 0)]);
  const routes = routeConnections(
    nodes,
    table([link("a", "b"), link("b", "a"), link("a", "c")]),
  );
  for (const path of routes.values()) assert.equal(path.length, 2);
  assert.notEqual(routes.get("a>b")![0].x, routes.get("b>a")![0].x);
});

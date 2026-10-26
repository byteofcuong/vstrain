import { expect, test } from "@playwright/test";

import { publishedFiles, SLUG, vi, type ColumnFile } from "./support";

/**
 * Kịch bản "du nhập" của viewer (`specs/SPEC-viewer-du-nhap-dot-bien.md`, D1): tô nhánh theo nước suy luận, rê chuột
 * vào nhánh thì thấy các nước có xác suất cao nhất, như `hover.js` của Auspice.
 */

type TraitFile = ColumnFile & { alternatives?: ([string, number][] | null)[] };

test("hovering a branch coloured by an inferred country lists its likeliest countries (D1)", async ({
  page,
  request,
}) => {
  const read = await publishedFiles(request);
  const tree = await read<{ tipNode: number[]; descendants: number[] }>("tree.json");
  const country = await read<TraitFile>("col.country.json");
  expect(country.alternatives, "the publication lists the likeliest countries of each node").toBeDefined();
  const tips = new Set(tree.tipNode);
  // Nhánh trong có ít nhất hai nước, nhiều mẫu trước (nhánh to dễ trúng chuột hơn).
  const candidates = country
    .alternatives!.map((list, node) => ({ node, list }))
    .filter(({ node, list }) => node > 0 && !tips.has(node) && (list?.length ?? 0) >= 2)
    .sort((a, b) => tree.descendants[b.node] - tree.descendants[a.node]);
  expect(candidates.length, "some branch has more than one likely country").toBeGreaterThan(0);

  await page.goto(`/#/d/${SLUG}?c=country`);
  await page.waitForFunction(() => (window.__vietstrain?.frames ?? 0) > 0 && window.__vietstrain!.stats !== null);
  const tooltip = page.getByRole("status");
  let checked = false;
  for (const { node, list } of candidates.slice(0, 20)) {
    const point = await page.evaluate((at) => window.__vietstrain!.branchPoint(at), node);
    if (!point) continue;
    await page.mouse.move(point.x, point.y);
    await tooltip.waitFor();
    // Điểm giữa nhánh có thể trúng một tip nằm ở đó: chỉ xét khi tooltip là của nhánh.
    if (!((await tooltip.textContent()) ?? "").includes(`Số con cháu: ${vi(tree.descendants[node])}`)) continue;
    // Như `hover.js` của Auspice: mỗi giá trị một dòng, kèm xác suất.
    const expected = list!.map(([value, probability]) => `${value} (${(100 * probability).toFixed(0)}%)`);
    const line = tooltip.locator(".hover-panel__line", { hasText: "(độ tin cậy):" });
    await expect(line.locator(".hover-panel__value")).toHaveText(expected);
    expect(list!.length).toBeLessThanOrEqual(4);
    checked = true;
    break;
  }
  expect(checked, "one of the branches was hovered").toBe(true);
});

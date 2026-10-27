import { describe, expect, it } from "vitest";

import { createScratch, drawTree } from "./draw";
import { scene } from "./draw.testkit";
import { smallTree } from "./fixtures";
import { parseTree } from "./parse";
import { composeSvg, SvgSurface } from "./svg";

describe("SvgSurface: bộ vẽ của cây ghi ra SVG thay cho canvas", () => {
  it("đoạn thẳng được vẽ nét thành một path, cùng màu, độ dày, độ mờ, kiểu đầu nét", () => {
    const svg = new SvgSurface();
    svg.strokeStyle = "#123456";
    svg.lineWidth = 2;
    svg.globalAlpha = 0.5;
    svg.lineCap = "square";
    svg.beginPath();
    svg.moveTo(0, 0);
    svg.lineTo(10, 0);
    svg.moveTo(0, 5);
    svg.lineTo(0, 15);
    svg.stroke();

    expect(svg.body()).toBe(
      '<path d="M0 0L10 0M0 5L0 15" fill="none" stroke="#123456" stroke-width="2" stroke-linecap="square" opacity="0.5"/>',
    );
  });

  it("vòng tròn đủ thành hai nửa cung; cung lẻ đi theo chiều kim đồng hồ như canvas", () => {
    const svg = new SvgSurface();
    svg.fillStyle = "#ff0000";
    svg.beginPath();
    svg.moveTo(14, 10);
    svg.arc(10, 10, 4, 0, 2 * Math.PI);
    svg.fill();
    svg.strokeStyle = "#000000";
    svg.beginPath();
    svg.moveTo(20, 0);
    svg.arc(0, 0, 20, 0, Math.PI / 2);
    svg.stroke();

    expect(svg.body()).toBe(
      '<path d="M14 10A4 4 0 1 1 6 10A4 4 0 1 1 14 10Z" fill="#ff0000"/>' +
        '<path d="M20 0A20 20 0 0 1 0 20" fill="none" stroke="#000000" stroke-width="1" stroke-linecap="butt"/>',
    );
  });

  it("chữ và hình chữ nhật; ký tự đặc biệt của XML được thoát", () => {
    const svg = new SvgSurface();
    svg.fillStyle = "#333333";
    svg.font = "700 14px sans-serif";
    svg.textAlign = "right";
    svg.textBaseline = "middle";
    svg.fillText("A<B & 'C'", 5, 6);
    svg.fillRect(0, 0, 3, 4);

    expect(svg.body()).toBe(
      '<text x="5" y="6" fill="#333333" style="font: 700 14px sans-serif" text-anchor="end" dominant-baseline="middle">' +
        "A&lt;B &amp; &apos;C&apos;</text>" +
        '<rect x="0" y="0" width="3" height="4" fill="#333333"/>',
    );
  });

  it("không có canvas để đo thì độ rộng chữ ước lượng 0,6 × cỡ chữ mỗi ký tự", () => {
    const svg = new SvgSurface();
    svg.font = "700 14px sans-serif";
    expect(svg.measureText("21I (Delta)").width).toBeCloseTo(11 * 14 * 0.6);
    svg.font = "500 10px sans-serif";
    expect(svg.measureText("E: K5R").width).toBeCloseTo(6 * 10 * 0.6);
  });

  it("cả cây vẽ qua drawTree: mỗi tip một vòng tròn được tô lõi rồi viền, mỗi nhánh một đoạn", () => {
    const svg = new SvgSurface();
    const tree = parseTree(smallTree());
    drawTree(svg, scene(tree, "rect", 100), createScratch());
    const body = svg.body();

    // Mỗi vòng tròn là hai nửa cung; lõi và viền của tip là hai path cùng hình.
    expect(body.match(/A4 4 0 1 1/g)?.length).toBe(4 * tree.tipCount);
    expect(body).toContain("stroke=");
  });
});

describe("composeSvg", () => {
  it("ghép tiêu đề, cây, legend và dòng ghi nguồn thành một file SVG", () => {
    const file = composeSvg({
      title: "DENV1 <Việt Nam>",
      subtitle: "Tô theo Genotype",
      credit: "VietStrain · nextstrain/dengue",
      tree: { width: 400, height: 300, body: '<path d="M0 0L1 1"/>' },
      legend: [
        { label: "DENV1/I", color: "#4c90c0" },
        { label: "A & B", color: "#cbb742" },
      ],
      background: "#ffffff",
      ink: "#111111",
      font: "sans-serif",
    });

    expect(file.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(file).toContain("DENV1 &lt;Việt Nam&gt;");
    expect(file).toContain('<path d="M0 0L1 1"/>');
    expect(file).toContain("A &amp; B");
    expect(file).toContain('fill="#cbb742"');
    expect(file).toContain("VietStrain · nextstrain/dengue");
  });
});

describe("SvgSurface, bố cục clock (Phase 41)", () => {
  it("ghi ra đường hồi quy dày 6 px, nhãn tốc độ và nhãn trục dọc căn phải", () => {
    const tree = parseTree(smallTree());
    const clockScene = scene(tree, "clock", 200, {
      width: 300,
      height: 300,
      clock: { showBranches: true, regression: { slope: 0.002, intercept: -4 }, label: "Tốc độ", labelY: 40 },
      guides: { kind: "grid", positions: [100], labels: ["2010"], minor: [], rows: [150], rowLabels: ["0.020"] },
    });
    const svg = new SvgSurface();

    drawTree(svg, clockScene, createScratch());

    const body = svg.body();
    expect(body).toMatch(/<path d="M0 [^"]*L300 [^"]*" fill="none" stroke="guide-text" stroke-width="6"/);
    expect(body).toContain(">Tốc độ</text>");
    expect(body).toMatch(/text-anchor="end"[^>]*>0\.020<\/text>/);
  });
});

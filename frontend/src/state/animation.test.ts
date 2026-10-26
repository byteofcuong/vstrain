import { describe, expect, it } from "vitest";

import { ANIMATION_TICK_MS, SPEEDS, animationTick, beginAnimation, type AnimationRun } from "./animation";

// Cây từ năm 2000 tới 2020: cửa sổ 0,075 × 20 = 1,5 năm; ở tốc độ vừa (30 s), mỗi nhịp 50 ms dời 50 × 20 / 30.000 năm.
const EXTENT: [number, number] = [2000, 2020];
const WIDTH = 1.5;
const STEP = (ANIMATION_TICK_MS * 20) / SPEEDS.medium;
const settings = { loop: false, cumulative: false, duration: SPEEDS.medium };

function run(from: AnimationRun, ticks: number): { windows: [number, number][]; last: AnimationRun | null } {
  const windows: [number, number][] = [];
  let current: AnimationRun | null = from;
  for (let i = 0; i < ticks && current; i++) {
    const { window, next } = animationTick(current);
    windows.push(window);
    current = next;
  }
  return { windows, last: current };
}

describe("beginAnimation, như animationController.js của Auspice", () => {
  it("chạy qua khoảng đang chọn, cửa sổ 7,5% và bước theo cả khoảng ngày của cây", () => {
    const begun = beginAnimation(EXTENT, [2005, 2015], null, settings);

    expect([begun.start, begun.end]).toEqual([2005, 2015]);
    expect(begun.left).toBe(2005);
    expect(begun.right).toBeCloseTo(2005 + WIDTH, 9);
    expect(begun.step).toBeCloseTo(STEP, 12);
  });

  it("ba tốc độ là 60, 30 và 15 giây", () => {
    expect(SPEEDS).toEqual({ slow: 60_000, medium: 30_000, fast: 15_000 });
    expect(beginAnimation(EXTENT, EXTENT, null, { ...settings, duration: SPEEDS.fast }).step).toBeCloseTo(2 * STEP, 12);
  });

  it("khoảng đang chọn hẹp (vừa dừng giữa chừng) thì chạy tiếp tới điểm cuối cũ, chưa có thì tới hết cây", () => {
    const narrow: [number, number] = [2010, 2011];

    const resumed = beginAnimation(EXTENT, narrow, [2002, 2018], settings);
    const fresh = beginAnimation(EXTENT, narrow, null, settings);

    expect([resumed.start, resumed.end, resumed.left]).toEqual([2002, 2018, 2010]);
    expect([fresh.start, fresh.end, fresh.left]).toEqual([2010, 2020, 2010]);
  });
});

describe("animationTick", () => {
  it("áp cửa sổ hiện tại rồi dời cả hai đầu một bước", () => {
    const { windows } = run(beginAnimation(EXTENT, EXTENT, null, settings), 3);

    expect(windows[0]).toEqual([2000, 2000 + WIDTH]);
    expect(windows[2][0]).toBeCloseTo(2000 + 2 * STEP, 9);
    expect(windows[2][1]).toBeCloseTo(2000 + WIDTH + 2 * STEP, 9);
  });

  it("tích luỹ thì đầu trái đứng yên", () => {
    const { windows } = run(beginAnimation(EXTENT, EXTENT, null, { ...settings, cumulative: true }), 5);

    expect(windows.map(([left]) => left)).toEqual([2000, 2000, 2000, 2000, 2000]);
    expect(windows[4][1]).toBeCloseTo(2000 + WIDTH + 4 * STEP, 9);
  });

  // Điểm cuối không rơi đúng vào một nhịp, để số nhịp không phụ thuộc sai số dấu phẩy động.
  it("không lặp: đầu phải chạm điểm cuối thì dừng (lượt sau không còn)", () => {
    const begun = beginAnimation(EXTENT, [2000, 2019.99], null, settings);
    const ticks = Math.ceil((19.99 - WIDTH) / STEP);

    const { windows, last } = run(begun, ticks + 5);

    expect(last).toBeNull();
    expect(windows).toHaveLength(ticks);
    expect(windows[windows.length - 1][1]).toBeLessThan(2019.99);
  });

  it("có lặp: đầu phải chạm điểm cuối thì về cửa sổ đầu", () => {
    const begun = beginAnimation(EXTENT, [2005, 2010.01], null, { ...settings, loop: true });
    const ticks = Math.ceil((5.01 - WIDTH) / STEP);

    const { windows, last } = run(begun, ticks + 1);

    expect(last).not.toBeNull();
    expect(windows[ticks]).toEqual([2005, 2005 + WIDTH]);
  });
});

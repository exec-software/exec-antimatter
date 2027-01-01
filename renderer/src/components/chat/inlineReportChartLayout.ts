import type { InlineReportChart } from '../../../../src/api/inlineReports';

type AxisValue = string | number;
type Domain = [number, number];

export interface ChartMark {
  series: number;
  x: AxisValue;
  y: number;
  left: number;
  top: number;
  bar?: { left: number; top: number; width: number; height: number };
}

interface ChartTick {
  value: AxisValue;
  position: number;
}

export function chartDomain(values: readonly number[], includeZero = false): Domain {
  if (!values.length) return [0, 1];
  const low = Math.min(...values, ...(includeZero ? [0] : []));
  const high = Math.max(...values, ...(includeZero ? [0] : []));
  if (low !== high) return [low, high];
  const padding = low === 0 ? 1 : Math.max(Number.MIN_VALUE, Math.abs(low) * 0.1);
  return [low - padding, high + padding];
}

export function inlineChartLayout(section: InlineReportChart, hidden: ReadonlySet<number>, width: number, height: number) {
  const visible = section.series.flatMap((series, index) => hidden.has(index) ? [] : [{ ...series, index }]);
  const points = visible.flatMap(series => series.points);
  const categorical = section.chart === 'bar' || typeof points[0]?.x === 'string';
  const categories = [...new Set(points.map(point => point.x))];
  const categoryIndex = new Map(categories.map((value, index) => [value, index]));
  const xDomain = categorical ? [0, 1] as Domain : chartDomain(points.map(point => Number(point.x)));
  const yValues = points.flatMap(point => point.y === null ? [] : [point.y]);
  const yDomain = chartDomain(yValues, section.chart === 'bar');
  const left = Math.min(63, width * 0.25);
  const right = Math.max(left + 1, width - 18);
  const top = 12;
  const bottom = Math.max(top + 1, height - 26);
  const plotWidth = right - left;
  const plotHeight = bottom - top;
  const slot = plotWidth / Math.max(1, categories.length);
  const yPosition = (value: number) => bottom - (value - yDomain[0]) / (yDomain[1] - yDomain[0]) * plotHeight;
  const xPosition = (value: AxisValue) => categorical
    ? left + ((categoryIndex.get(value) ?? 0) + 0.5) * slot
    : left + (Number(value) - xDomain[0]) / (xDomain[1] - xDomain[0]) * plotWidth;
  const zero = yPosition(0);
  const yTicks: ChartTick[] = Array.from({ length: 5 }, (_, index) => {
    const value = yDomain[0] + (yDomain[1] - yDomain[0]) * index / 4;
    return { value, position: yPosition(value) };
  });
  const xDivisions = Math.max(2, Math.floor(plotWidth / 90));
  const xTicks: ChartTick[] = categorical
    ? categories.filter((_, index) => index % Math.max(1, Math.ceil(categories.length / xDivisions)) === 0)
        .map(value => ({ value, position: xPosition(value) }))
    : Array.from({ length: xDivisions }, (_, index) => {
        const value = xDomain[0] + (xDomain[1] - xDomain[0]) * index / (xDivisions - 1);
        return { value, position: xPosition(value) };
      });
  const band = Math.min(72, slot * 0.76);
  const barWidth = band / Math.max(1, visible.length);
  const series = visible.map(({ index, points }, seriesSlot) => ({
    index,
    marks: points.map((point): ChartMark | null => {
      if (point.y === null) return null;
      const center = xPosition(point.x);
      const y = yPosition(point.y);
      if (section.chart !== 'bar') return { series: index, x: point.x, y: point.y, left: center, top: y };
      const left = center - band / 2 + seriesSlot * barWidth;
      return {
        series: index, x: point.x, y: point.y, left: left + barWidth / 2, top: y,
        bar: { left, top: Math.min(y, zero), width: Math.max(0.5, barWidth * 0.93), height: Math.max(1, Math.abs(y - zero)) },
      };
    }),
  }));
  return {
    left, top, right, bottom, zero, xTicks, yTicks, series,
    marks: series.flatMap(series => series.marks.filter((mark): mark is ChartMark => mark !== null)),
  };
}

export function nearestChartMark(marks: readonly ChartMark[], x: number, y: number): number {
  let index = -1;
  let smallestDistance = 12 * 12;
  marks.forEach((mark, position) => {
    const bar = mark.bar;
    if (bar && x >= bar.left && x <= bar.left + bar.width && y >= bar.top && y <= bar.top + bar.height) {
      index = position;
      smallestDistance = 0;
    }
    const distance = (mark.left - x) ** 2 + (mark.top - y) ** 2;
    if (distance < smallestDistance) {
      index = position;
      smallestDistance = distance;
    }
  });
  return index;
}

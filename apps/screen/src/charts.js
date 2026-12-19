import { init, use, graphic } from 'echarts/core';
import { LineChart, BarChart } from 'echarts/charts';
import { GridComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { integer } from './data.js';

use([LineChart, BarChart, GridComponent, TooltipComponent, CanvasRenderer]);

const ink = '#a8bdcc';
const mint = '#5ce6cb';
const blue = '#8accff';
const font = '"Barlow Semi Condensed", "PingFang SC", sans-serif';

export function mountChart(host, onSelect) {
  let chart;
  let report;
  let running = false;
  let activeDay = -1;

  function draw() {
    if (!report?.days.length) {
      chart?.dispose();
      chart = undefined;
      document.getElementById('chart-unit').textContent = 'kWh';
      return;
    }
    if (!host.clientWidth || !host.clientHeight) return;
    if (!chart) {
      chart = init(host, null, { devicePixelRatio: Math.min(window.devicePixelRatio, 2) });
      chart.getZr().on('click', ({ offsetX, offsetY }) => {
        const pixel = [offsetX, offsetY];
        if (!report?.days.length || !chart.containPixel('grid', pixel)) return;
        onSelect(chart.convertFromPixel({ xAxisIndex: 0 }, offsetX));
      });
    }
    const labels = report.days.map(day => day.date.slice(-2));
    const values = running ? report.cumulative : report.days.map(day => day.kwh);
    const gradient = new graphic.LinearGradient(0, 0, 0, 1, [
      { offset: 0, color: running ? '#65baff86' : '#61dec7' },
      { offset: 1, color: running ? '#5493df02' : '#21867d80' }
    ]);
    const size = host.clientWidth > 320 ? 13 : 11;
    const yMax = Math.max(...values);
    const scale = yMax >= 100000 ? 10000 : 1;
    chart.setOption({
      animation: false,
      textStyle: { fontFamily: font, color: ink, fontSize: size },
      grid: { top: 12, bottom: 24, left: 36, right: 8 },
      tooltip: {
        trigger: 'axis', confine: true, renderMode: 'richText',
        backgroundColor: '#0d2232f5', borderColor: '#375568', padding: [8, 10],
        textStyle: { color: '#eeffff', fontSize: 12 },
        axisPointer: { type: 'shadow', shadowStyle: { color: '#cde7ff15' } },
        formatter: ([item]) => {
          const day = report.days[item.dataIndex];
          return `${day.date}\n${running ? '累计' : '当日'}  ${integer(item.value)} kWh`;
        }
      },
      xAxis: {
        type: 'category', data: labels,
        axisLine: { lineStyle: { color: '#57758487' } }, axisTick: { show: false },
        axisLabel: {
          color: ink, fontSize: size, hideOverlap: true, showMaxLabel: true,
          interval: i => i === 0 || (i + 1) % 5 === 0
        }
      },
      yAxis: {
        type: 'value', min: 0, splitNumber: 4, minInterval: 1,
        axisLabel: { color: ink, fontSize: size, formatter: n => String(n / scale), hideOverlap: true },
        splitLine: { lineStyle: { color: '#a6d2e327', type: 'dashed' } }
      },
      series: [{
        type: running ? 'line' : 'bar',
        barWidth: '66%', itemStyle: { color: running ? blue : gradient, borderRadius: [2, 2, 0, 0] },
        areaStyle: running ? { color: gradient } : undefined,
        lineStyle: { width: 2.3 }, symbol: 'circle', symbolSize: 0,
        data: values.map((value, index) => index === activeDay
          ? { value, symbolSize: 7, itemStyle: { color: '#ffcf80', borderColor: running ? '#fff2dd' : undefined } }
          : value),
        emphasis: { itemStyle: { color: running ? blue : mint } }
      }]
    }, { notMerge: true });
    document.getElementById('chart-unit').textContent = scale === 1 ? 'kWh' : '万 kWh';
  }

  new ResizeObserver(() => {
    chart?.resize();
    draw();
  }).observe(host);

  return (nextReport, cumulative, dayIndex) => {
    report = nextReport;
    running = cumulative;
    activeDay = dayIndex;
    draw();
  };
}

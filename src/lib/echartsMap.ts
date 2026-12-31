import * as echarts from 'echarts/core';
import { MapChart, ScatterChart, HeatmapChart } from 'echarts/charts';
import {
  GeoComponent,
  VisualMapComponent,
  TooltipComponent,
  LegendComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type {
  MapSeriesOption,
  ScatterSeriesOption,
  HeatmapSeriesOption,
} from 'echarts/charts';
import type {
  GeoComponentOption,
  VisualMapComponentOption,
  TooltipComponentOption,
  LegendComponentOption,
} from 'echarts/components';

echarts.use([
  MapChart,
  ScatterChart,
  HeatmapChart,
  GeoComponent,
  VisualMapComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer,
]);

export type PrismMapEChartsOption = echarts.ComposeOption<
  | MapSeriesOption
  | ScatterSeriesOption
  | HeatmapSeriesOption
  | GeoComponentOption
  | VisualMapComponentOption
  | TooltipComponentOption
  | LegendComponentOption
>;

export type PrismMapSeriesOption =
  | MapSeriesOption
  | ScatterSeriesOption
  | HeatmapSeriesOption;

export { echarts };

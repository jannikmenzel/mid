import { smoothPath, TrendArea, useWidth } from "@mid/ui";
import { type TrendPoint } from "../lib/api";

const HEIGHT = 44;
const EDGE = 4;

const day = (iso: string) => Date.parse(iso) / 86_400_000;

export function WeightLine({ trend }: { trend: TrendPoint[] }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const weights = trend.map((p) => p.weight_g);
  const low = Math.min(...weights);
  const span = Math.max(1000, Math.max(...weights) - low);
  const first = day(trend[0].date);
  const last = trend[trend.length - 1];
  const single = trend.length === 1;
  const x = (i: number) => EDGE + ((day(trend[i].date) - first) / (day(last.date) - first)) * (width - 2 * EDGE);
  const y = (v: number) => (single ? HEIGHT / 2 : HEIGHT - EDGE - ((v - low) / span) * (HEIGHT - 2 * EDGE));
  const line = single ? "" : smoothPath(weights, x, y);
  return (
    <div ref={ref} aria-hidden className="self-center min-w-0 flex-1" style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg width={width} height={HEIGHT} className="block">
          {single ? (
            <line x1={EDGE} x2={width - EDGE} y1={y(low)} y2={y(low)} stroke="var(--pos)" strokeWidth={1.75} strokeLinecap="round" strokeDasharray="1 6" opacity={0.6} />
          ) : (
            <TrendArea line={line} from={EDGE} to={width - EDGE} floor={HEIGHT} color="var(--pos)" round />
          )}
          <circle cx={width - EDGE} cy={y(last.weight_g)} r={3} fill="var(--pos)" />
        </svg>
      )}
    </div>
  );
}

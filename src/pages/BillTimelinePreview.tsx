import { Link, useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import billBackground from '@/assets/bill_single_page.jpg';

// Illustrative data only: this page never reads or writes customer records.
const exampleDays = [
  { date: '28/12', total: '3h 12m', blocks: [[9, 10.5], [11.5, 13.2]] },
  { date: '29/12', total: '1h 25m', blocks: [[8.5, 9 + 55 / 60]] },
  { date: '30/12', total: '2h 10m', blocks: [[10, 11], [13, 14 + 10 / 60]] },
];

export default function BillTimelinePreview() {
  const [params, setParams] = useSearchParams();
  const multiDay = params.get('days') === '3';
  const days = multiDay ? exampleDays : exampleDays.slice(0, 1);
  const totalTime = multiDay ? '6h 47m' : '3h 12m';
  const amount = multiDay ? '$610.50' : '$288.00';
  const axisX = 170;
  const axisWidth = 405;
  const timeX = (hour: number) => axisX + ((hour - 8) / 8) * axisWidth;
  const axisY = 457 + days.length * 29;
  const chooseDays = (count: string) => setParams(previous => {
    const next = new URLSearchParams(previous);
    next.set('days', count);
    return next;
  });

  return (
    <main className="min-h-screen bg-muted px-3 py-6 text-foreground sm:px-6">
      <div className="mx-auto max-w-[800px]">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Bill timeline preview</h1>
            <p className="mt-1 text-sm text-muted-foreground">Mockup only — your real bill PDFs are unchanged.</p>
          </div>
          <Button variant="outline" asChild><Link to="/auth">Back to app</Link></Button>
        </div>
        <div className="mb-4 flex flex-wrap items-center gap-2" aria-label="Example duration">
          <Button variant={multiDay ? 'outline' : 'default'} aria-pressed={!multiDay} onClick={() => chooseDays('1')}>1-day example</Button>
          <Button variant={multiDay ? 'default' : 'outline'} aria-pressed={multiDay} onClick={() => chooseDays('3')}>3-day example</Button>
          <span className="ml-auto text-sm font-semibold">One bill page · US Letter</span>
        </div>
        <div className="overflow-hidden border-2 border-border bg-white shadow-lg">
          <svg viewBox="0 0 768 994" role="img" aria-labelledby="bill-preview-title" aria-describedby="bill-preview-description" className="block h-auto w-full" style={{ color: '#171717', fontFamily: 'Arial, Helvetica, sans-serif' }}>
            <title id="bill-preview-title">{multiDay ? 'Three-day' : 'One-day'} sample bill with compact workday timeline</title>
            <desc id="bill-preview-description">Sample client and charges. The timeline sits above the unchanged bottom-right total on the same bill page. Colored blocks show work, empty gaps show pauses.</desc>
            <image href={billBackground} x="0" y="0" width="768" height="994" />
            <g fill="currentColor">
              <text x="71" y="174" fontSize="18" fontWeight="bold" fill="#800080">Bill to:</text>
              <text x="71" y="192" fontSize="13" fontWeight="bold">Sample Customer</text>
              <text x="71" y="210" fontSize="12">2018 Toyota Camry · Sample repair job</text>
              <text x="697" y="192" textAnchor="end" fontSize="12">Billed on: 30/12/2026</text>
              <text x="71" y="263" fontSize="12" fontWeight="bold">DESCRIPTION</text>
              <text x="557" y="263" textAnchor="end" fontSize="12" fontWeight="bold">TIME</text>
              <text x="697" y="263" textAnchor="end" fontSize="12" fontWeight="bold">AMOUNT</text>
              <path d="M71 274 H697" stroke="#171717" strokeWidth="1.5" />
              <text x="71" y="298" fontSize="13">Diagnostics &amp; repair</text>
              <text x="557" y="298" textAnchor="end" fontSize="13">{totalTime}</text>
              <text x="697" y="298" textAnchor="end" fontSize="13">{amount}</text>
              <text x="71" y="320" fontSize="11" fill="#555">Labor · Sample rate: $90.00/hour</text>
              <text x="462.44" y="853.83" fontSize="20.08" fontWeight="bold">TOTAL:</text>
              <text x="686.19" y="853.83" textAnchor="end" fontSize="20.08" fontWeight="bold">{amount}</text>
              <path d="M71 399 H697" stroke="#800080" strokeWidth="1.5" />
              <text x="71" y="424" fontSize="14" fontWeight="bold" fill="#800080">Workday Timeline</text>
              <text x="697" y="424" textAnchor="end" fontSize="11" fontWeight="bold">{totalTime} across {days.length} {days.length === 1 ? 'day' : 'days'}</text>
              {days.map((day, index) => {
                const y = 444 + index * 29;
                return (
                  <g key={day.date}>
                    <text x="71" y={y + 13} fontSize="12" fontWeight="bold">{day.date}</text>
                    <rect x={axisX} y={y} width={axisWidth} height="17" rx="2" fill="#eeeeee" />
                    {[8, 10, 12, 14, 16].map(hour => <line key={hour} x1={timeX(hour)} x2={timeX(hour)} y1={y} y2={y + 17} stroke="#d4d4d4" />)}
                    {day.blocks.map(([start, end], blockIndex) => <rect key={blockIndex} x={timeX(start)} y={y} width={timeX(end) - timeX(start)} height="17" rx="2" fill="#800080" />)}
                    <text x="697" y={y + 13} fontSize="12" textAnchor="end" fontWeight="bold">{day.total}</text>
                  </g>
                );
              })}
              {[8, 10, 12, 14, 16].map(hour => <text key={hour} x={timeX(hour)} y={axisY} fontSize="10" textAnchor="middle" fill="#555">{hour === 12 ? '12 PM' : hour > 12 ? `${hour - 12} PM` : `${hour} AM`}</text>)}
              <rect x="71" y={axisY + 17} width="9" height="9" rx="1" fill="#800080" />
              <text x="87" y={axisY + 25} fontSize="10">Time worked</text>
              <rect x="173" y={axisY + 17} width="9" height="9" rx="1" fill="#eeeeee" stroke="#aaa" />
              <text x="189" y={axisY + 25} fontSize="10">Gaps = no work recorded</text>
              <text x="697" y="973" textAnchor="end" fontSize="10" fill="#555">Sample layout · Page 1 of 1</text>
            </g>
          </svg>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">Illustrative customer, hours, and prices. Purple blocks show actual work periods; the timeline stays compact, above the total. TOTAL keeps its current bottom-right position.</p>
      </div>
    </main>
  );
}
import { usePlanningRecords } from '../lib/approvedNearby';
import { showApprovedNearby, useAppStore } from '../store/useAppStore';
import { FutureSightlineToggle } from './FutureSightlineToggle';

export function ApprovedNearbyControl() {
  const lang = useAppStore(s => s.lang), he = lang === 'he';
  const selected = useAppStore(showApprovedNearby);
  const setSelected = useAppStore(s => s.setApprovedNearby);
  const available = useAppStore(s => s.terrainMode === 'proposed');
  const {data, error} = usePlanningRecords();
  return <div className="rounded-xl border border-slate-700 bg-slate-900/60 px-2.5 pb-2">
    <label className="flex items-center justify-between gap-2 min-h-11 text-xs cursor-pointer">
      <span title={he?'תא תכנית מאושרת וסימון שלב א׳; לא בניינים קיימים':'Approved plan cell and Stage A marker; not existing buildings'}>{he ? 'רשומות תכנון נוספות בסביבה' : 'Nearby planning records'}</span>
      <input type="checkbox" checked={selected && available} disabled={!available} aria-describedby="planning-records-note"
        onChange={e => setSelected(e.target.checked)} className="w-4 h-4 accent-cyan-400" />
    </label>
    <p id="planning-records-note" className="text-[11px] leading-snug text-slate-300">
      {he ? 'רשומות נבחרות, במצב המוצע בלבד. קו תכלת מסמן תא שטח בתב״ע מאושרת, לא קו מתאר של בניין. סרגל ענברי מסמן נקודה מרשומת ת״י 5281 בשלב א׳. אלה אינם היתרי בנייה ואינם חוסמים את השמש או את קווי הראייה במודל הנוכחי.'
        : 'Selected records, proposed view only. A cyan outline marks an approved plan cell, not a building footprint. An amber gauge marks an SI 5281 Stage A registry point. Neither is a building permit or blocks the current modeled sea view or sunlight.'}
    </p>
    <p className="text-[11px] text-slate-300">{he?'הדפנות השקופות ממחישות את מגבלת הגובה מעל פני השטח במודל. גובה הכניסה הקובעת אינו ידוע: זו אינה מעטפת חוקית תלת־ממדית או נפח שמותר לבנות בכל המגרש.':
      'The translucent sides illustrate the height limit above modeled terrain. The designated entrance elevation is unknown: this is neither a legal 3D envelope nor permission to build across the whole lot.'}</p>
    <div className="mt-2 text-xs"><FutureSightlineToggle lang={lang} describedBy="future-plan-note"/></div>
    <p id="future-plan-note" className="text-[11px] text-slate-300">{he
      ? 'הבדיקה מציגה גם את הרשומות. כיבוי שכבת הרשומות מכבה את הבדיקה. רק קווי ראייה הפתוחים כיום וחוצים דופן של תא מאושר נספרים, פעם אחת לכל קו. נקודות שלב א׳ אינן נכללות.'
      : 'The check also shows these records. Turning the records layer off turns the check off. It counts each currently clear ray that crosses approved plan-cell sides once; Stage A points are excluded.'}</p>
    {selected && available && (data ? <ul className="mt-2 space-y-2 text-[11px] leading-snug text-slate-200">
      {data.statutory.map(p => <li key={`${p.plan}/${p.cell}`}>
        <strong>{p.name[lang]}</strong> · {he ? 'תכנית' : 'Plan'} <bdi>{p.plan}</bdi>, {he ? 'תא' : 'cell'} <bdi>{p.cell}</bdi>.
        {' '}{he ? `עד ${p.floors_above_designated_entrance} קומות מעל הכניסה הקובעת`
          : `Up to ${p.floors_above_designated_entrance} floors above the designated entrance`}
        {p.height_m_above_designated_entrance!=null && <> · <bdi>{p.height_m_above_designated_entrance} m</bdi> {he?'מעל המפלס הקובע':'above the reference level'}</>}
        {p.max_asl_m!=null&&<> · <bdi>{p.max_asl_m} m</bdi> {he?'מעל פני הים':'ASL'}</>}
        {p.partial_top_floor && (he ? ', כולל קומה עליונה חלקית' : ', including a partial top floor')}.
        {p.reason&&<>{' · '}{p.reason==='no_standing_footprint_matched'
          ?(he?'לא אותרה תכסית קיימת תואמת':'No matching standing footprint')
          :(he?'התחדשות או שלב ביצוע לא מאומת':'Redevelopment or unconfirmed build phase')}</>}
        {' '}<a href={p.rights_url} target="_blank" rel="noreferrer" className="underline">{he ? 'טבלת זכויות' : 'Rights table'} {p.table}</a>
      </li>)}
      {data.stage_a.map(r => <li key={r.building_id}>
        <strong>{r.name[lang]}</strong> · {he ? `שלב א׳, ${r.floors_above_ground} קומות מעל הקרקע. הסרגל מסמל ${data.marker.metres_per_floor} מ׳ לקומה, ברדיוס המחשה של ${data.marker.radius_m} מ׳; לא גובה גג מדוד.`
          : `Stage A: ${r.floors_above_ground} above-ground floors. Gauge scale: ${data.marker.metres_per_floor} m per floor; ${data.marker.radius_m} m display radius. Not a measured roof.`}
        {' '}<a href={r.source_url} target="_blank" rel="noreferrer" className="underline">{he ? 'רשומת ת״י 5281' : 'SI 5281 record'} <bdi>{r.project_id}</bdi></a>
      </li>)}
    </ul> : <p role="status" className="mt-2 text-[11px]">{error
      ? (he ? 'טעינת הרשומות נכשלה. אפשר לכבות ולהפעיל את השכבה כדי לנסות שוב.' : 'Records unavailable. Turn the layer off and on to retry.')
      : (he ? 'טוען רשומות תכנון…' : 'Loading planning records…')}</p>)}
  </div>;
}

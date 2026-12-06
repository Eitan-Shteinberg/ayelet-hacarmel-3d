import type { CityHeightDistribution, SceneMetadata } from '../types';
import { t } from '../i18n/translations';

export function CitySkylineEvidence({city,he}:{city:SceneMetadata['osm_city'];he:boolean}) {
  const heights=city.height_distribution;
  if(!heights)return null;
  const study=city.atlas_study,experiment=study?.experiment;
  const rows:[string,(v:CityHeightDistribution)=>number][]=[
    [he?'מבנים במודל':'Modeled buildings',v=>v.n],
    [he?'גובה ממוצע (מ׳)':'Mean height (m)',v=>v.mean_m],
    [he?'חציון (מ׳)':'Median (m)',v=>v.median_m],
    [he?'אחוזון 95 (מ׳)':'95th percentile (m)',v=>v.p95_m],
    ...(['15','25','35'] as const).map((h):[string,(v:CityHeightDistribution)=>number]=>[
      he?`מבנים מגובה ${h} מ׳`:`Buildings ≥${h} m`,v=>v.at_least_m[h]]),
  ];
  return <details className="rounded-xl border border-slate-700 p-3 space-y-2">
    <summary className="cursor-pointer font-semibold">{he?'קו הרקיע: גבהים, גגות וראיות':'City skyline: heights, roofs and evidence'}</summary>
    <table className="w-full"><thead><tr><th scope="col" className="text-start">{he?'מדד':'Measure'}</th>
      <th scope="col">{he?'לפני':'Before'}</th><th scope="col">{he?'במודל':'This model'}</th>
      {experiment&&<th scope="col">{he?'ניסוי ML בלבד':'ML trial only'}</th>}</tr></thead>
      <tbody>{rows.map(([label,get])=><tr key={label}><th scope="row" className="text-start font-normal">{label}</th>
        {[heights.before,heights.after,...(experiment?[experiment.research_distribution]:[])].map((v,i)=>
          <td key={i} className="text-center"><bdi>{get(v).toLocaleString(he?'he':'en')}</bdi></td>)}</tr>)}</tbody>
    </table>
    {city.statutory_towers&&<div className="space-y-2">
      <strong>{t(he?'he':'en','statutoryCeiling')}</strong>
      <p>{he?`ב־${city.statutory_towers.applied} מבנים נעשה שימוש בתקרת גובה מתכנית מאושרת על תכסית קיימת ממופה. הבדיקה בוחרת מבנים עיקריים, לא מבני שירות. גובה הגג בפועל עשוי להיות נמוך יותר, ומפלס הכניסה הקובעת אינו מדוד במודל.`:
        `${city.statutory_towers.applied} mapped standing buildings use a plan ceiling as their modeled height. The match is to a main building, not to every structure in the parcel. The roof can be lower, and the legal entrance datum is not surveyed here.`}</p>
      {Object.entries(city.statutory_towers.by_plan).map(([plan,count])=>{
        const ref=city.statutory_towers!.references.find(r=>r.plan===plan);
        return ref&&<p key={plan}><a className="underline" href={`${ref.pdf_url}#page=${ref.page}`} target="_blank" rel="noreferrer">
          <bdi>{plan}</bdi> · {he ? ref.neighborhood_he||ref.neighborhood : ref.neighborhood}</a>: {count} {he?'מבנים':'buildings'}</p>;
      })}
      <p>{he?'מבנה עיר היה החסימה הראשונה בקרני הראייה לים (לפני ← כעת):':'City buildings as the first obstruction on nearshore rays (before → now):'}{' '}
        <bdi dir="ltr">{Object.values(city.statutory_towers.sightline_comparison.before).reduce((s,n)=>s+n,0)} → {Object.values(city.statutory_towers.sightline_comparison.after).reduce((s,n)=>s+n,0)} / {city.statutory_towers.sightline_comparison.rays}</bdi>.
        {' '}{he?'תקרת תכנון יכולה להסתיר מים שייראו מתחת לגג נמוך יותר בפועל.':'A plan ceiling can obscure modeled water that a lower actual roof would leave visible.'}</p>
      {city.statutory_towers.reviewed_plans&&<details>
        <summary>{he?'תכניות שנבדקו, לרבות זכויות שלא הוחלו':'Plans reviewed, including rights not applied'}</summary>
        <ul>{city.statutory_towers.reviewed_plans.map(p=><li key={p.plan}>
          {p.pdf_sha256 ? <a href={p.takanon_url} target="_blank" rel="noreferrer" className="underline"><bdi>{p.plan}</bdi></a> : <bdi>{p.plan}</bdi>}
          {' · '}{he?({current:'בתוקף',current_with_exclusions:'בתוקף, עם הסתייגויות',future_only:'תכנון עתידי בלבד',historical:'תכנית קודמת',
            withhold:'לא הוחל',review_only:'לבדיקה בלבד'}[p.status]??p.status):p.status.replaceAll('_',' ')}
          {!he&&<p>{p.reason}</p>}</li>)}</ul>
      </details>}
    </div>}
    <p><a href="https://huggingface.co/datasets/zhu-xlab/GBA.LoD1" target="_blank" rel="noreferrer" className="underline">
      Zhu et al., GlobalBuildingAtlas (ESSD 2025)</a>{' · '}
      <a href="https://creativecommons.org/licenses/by-nc/4.0/" target="_blank" rel="noreferrer" className="underline">CC BY-NC 4.0</a>.
      {' '}{he?'הגבהים הם אומדני למידת מכונה, לא מדידות של גגות. שכבת התכסיות מסופקת בנפרד ברישיון ODbL.':
        'The LoD1 heights are machine-learning estimates, not surveyed roof elevations. The polygon layer is separately licensed under ODbL.'}</p>
    {study&&experiment&&<>
      {study.private_build&&<p className="text-amber-200">{he?'עותק מחקר לא־מסחרי מקומי. בניגוד לגרסה הציבורית, הוא מציג בפועל את אומדני ה־ML. אסור להציגו כמודל מאומת.':
        'Local noncommercial research copy: unlike the public baseline, this scene actually renders the trial ML heights. It is not a verified replacement.'}</p>}
      <p>{he?
        `ב־${study.delivered_geometry_pairs} מבנים במודל נמצאה התאמה גאומטרית יחידה. מתוך ${study.direct_id_check.city_way_ids} מזהי דרכי OSM נמצאו ${study.direct_id_check.matching_native_ids} התאמות מזהה ישירות. הניסוי הלא־מסחרי החליף ${experiment.eligible_ml} אומדנים; במודל הציבורי ${study.public_ml_heights} גבהים מהאטלס. לא התקבל אישור להפצת המאגר המאוחד, והמדגם הקטן אינו מאמת את דיוק הגבהים.`
        : `There are ${study.delivered_geometry_pairs.toLocaleString()} one-to-one polygon matches among rendered buildings; ${study.direct_id_check.matching_native_ids} of ${study.direct_id_check.city_way_ids.toLocaleString()} OSM way IDs matched directly. The noncommercial trial replaced ${experiment.eligible_ml.toLocaleString()} estimates; the public city uses ${study.public_ml_heights} Atlas heights. Combined redistribution was not cleared and the small validation sample does not establish accuracy.`}</p>
      <p>{he?'אחרי סינון: אומדן ML פחות מקור במטרים. קומות כפול 3.1 הן אומדן, לא מדידה. מקף מציין ערך שאינו ניתן לחישוב.':
        'After screening: ML minus reference, in metres. Floors × 3.1 are proxies, not measured roofs. A dash means the statistic is undefined.'}</p>
      <div className="overflow-x-auto"><table className="w-full text-center text-xs"><thead><tr>
        {[he?'מקור':'Reference','n / N','MAE',he?'חציון':'Median','RMSE','r'].map(t=><th scope="col" key={t}>{t}</th>)}
      </tr></thead><tbody>{(['mapped_height_m','mapped_levels_x_3_1m','si5281_floors_x_3_1m'] as const).map((k,i)=>{
        const v=experiment.reference_errors[k];return <tr key={k}><th scope="row" className="text-start font-normal">
          {(he?['גובה מתויג','קומות במפה','קומות ת״י 5281']:['Mapped height','Mapped floors','SI 5281 floors'])[i]}</th>
          <td><bdi>{v.n}/{v.available}</bdi></td>{[v.mae_m,v.median_signed_m,v.rmse_m,v.pearson_r].map((x,j)=>
            <td key={j}><bdi>{x??'—'}</bdi></td>)}</tr>;
      })}</tbody></table></div>
      <p>{he?`מקטעי ATL08 שחפפו לתכסיות: ${experiment.atl08.segments_intersecting_city_footprints}; חפיפות למבנים בגובה 35 מ׳ ומעלה: ${experiment.atl08.segments_intersecting_at_least_35m}. גובה הצמרת אינו מדידת גג.`:
        `${experiment.atl08.segments_intersecting_city_footprints} approximate ATL08 segment swaths intersect footprints, ${experiment.atl08.segments_intersecting_at_least_35m} intersect buildings ≥35 m. ATL08 canopy height is not a roof measurement.`}</p>
    </>}
    {city.tower_geometry&&<p>{he?
      `${city.tower_geometry.exact_footprints} מבנים מגובה 18 מ׳ שומרים על המצולע הממופה. ${city.tower_geometry.schematic_cores} מבני גג סכמטיים מוכלים בתכסית ובגובה הכולל. המיקום להמחשה בלבד.`
      : `${city.tower_geometry.exact_footprints} buildings at least 18 m tall retain their mapped polygon rather than a box. ${city.tower_geometry.schematic_cores} illustrative rooftop cores fit inside the footprint and the stated height. Their positions are not surveyed.`}</p>}
    {city.orthophoto_roof_color_counts&&<p>{he?'סיווג צבע לפי תצלום אוויר, מתוך המבנים שמוצגים:':'Orthophoto roof-color evidence among rendered buildings:'}{' '}
      {(['terracotta','light_flat','grey_flat','unclassified'] as const).map((key,i)=><span key={key}>
        {i>0?' · ':''}{(he?['גוון רעפים','בהיר','אפור','ללא סיווג']:['terracotta','light','grey','unclassified'])[i]}{' '}
        <bdi>{city.orthophoto_roof_color_counts![key]??0}</bdi></span>)}.
      {' '}{he?'צבע אינו מדידת חומר או צורת גג. בהיעדר מקור מפורש מוצגת מסה פשוטה ולא גג רעפים משוער.':
        'Color is not a roof material or shape survey. Without mapped shape or sufficient color evidence, the model uses plain massing rather than inventing a pitched roof.'}</p>}
    {city.roof_evidence&&(city.roof_evidence.photo?<p><bdi>{city.roof_evidence.photo.source} · {city.roof_evidence.photo.attribution} · {city.roof_evidence.photo.acquisition_date} · {city.roof_evidence.photo.license}</bdi></p>:
      <p>{he?'לא נמצא תצלום ברזולוציית גג עם הרשאה להפקת מאגר צבעים. פסיפס Esri מוצג במפה בלבד; התאריכים של שכבות המקור בשטח העיר הם':
        'No roof-scale image with verified offline derivation rights was available. The Esri mosaic is display imagery only. Source footprints intersecting the city have acquisition dates'}
        {' '}<bdi>{city.roof_evidence.source_review.world_imagery.city_intersecting_acquisitions.join(', ')}</bdi>.{' '}
        <a className="underline" target="_blank" rel="noreferrer" href={city.roof_evidence.source_review.world_imagery.layer_terms}>{he?'תנאי השימוש':'Imagery terms'}</a></p>)}
    {city.west_corridor&&<p>{he?`${city.west_corridor.west_intersecting_rows} מצולעי אטלס חופפים לחלון הבדיקה ממערב. תכסיות חדשות עם ראיה עצמאית: ${city.west_corridor.confirmed_new_footprints}. זו אינה הוכחה שאין מבנים חסרים.`:
      `${city.west_corridor.west_intersecting_rows.toLocaleString()} Atlas outlines intersect the west review window. Independently confirmed additions: ${city.west_corridor.confirmed_new_footprints}. This does not demonstrate that the map is complete.`}</p>}
  </details>;
}

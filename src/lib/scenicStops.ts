import type { Point3, StopId } from '../store/flightGuide';

type ScenicStop = {
  id: StopId;
  point: Point3;
  name: { en: string; he: string };
  description: { en: string; he: string };
};

// Compositions in the model's (east, height, south) coordinates, not launch sites.
export const SCENIC_STOPS: readonly ScenicStop[] = [
  {id:'ridge', point:[4700,486,-40], name:{en:'Ridge shoulder',he:'כתף הרכס'},
    description:{en:'Look west over the folds of the Carmel toward the city and the sea.',
      he:'מבט מערבה מעל קפלי הכרמל, אל העיר והים.'}},
  {id:'terraces', point:[64,175,-12], name:{en:'Stepped terraces',he:'הטרסות המדורגות'},
    description:{en:'Look across Plot 16 toward the coastal plain. In the proposed scene, the roofs step down the hillside.',
      he:'מבט מעל מגרש 16 אל מישור החוף. בתרחיש המוצע הגגות יורדים במדרגות במורד ההר.'}},
  {id:'bend', point:[-15,146,69], name:{en:'The street bend',he:'עיקול הרחוב'},
    description:{en:'From the alignment of planned Street 5, look toward the proposed roundabout between the terraces.',
      he:'מתוואי רחוב 5 המתוכנן מביטים לעבר הכיכר המוצעת בין הטרסות.'}},
  {id:'city', point:[-1130,153,-40], name:{en:'City to coast',he:'מהעיר אל החוף'},
    description:{en:'The streets of Tirat Carmel stretch out below, with Route 4 between the city and the shore.',
      he:'רחובות טירת כרמל פרושים למטה, וכביש 4 עובר בין העיר לחוף.'}},
  {id:'sea', point:[-2855,95,-40], name:{en:'Looking inland',he:'מבט מן הים'},
    description:{en:'Look back from the modeled Mediterranean toward the city and the rising Carmel.',
      he:'מבט חזרה מרצועת הים שבמודל אל העיר והכרמל המתנשא מאחוריה.'}},
];

import type { PhotoReference } from './photoMatch';
import registration from '../../pipeline/photo-registration.json';

// Original capture metadata and angular fits are documented separately from the rendered DSM.
export const photos: PhotoReference[] = [{
  id:'east', title:'Choresh 2', image:'choresh-2.webp', author:'Gideon Pisanty (Gidip)',
  original:'https://upload.wikimedia.org/wikipedia/commons/d/d1/Choresh_2.JPG',
  originalSha256:'35bdc0ffbc75b8a65a246df784ab48f78982a7d4d69d2f716ad2241a29a8c4c4',
  source:'https://commons.wikimedia.org/wiki/File:Choresh_2.JPG',license:'CC BY 3.0',licenseUrl:'https://creativecommons.org/licenses/by/3.0/',
  taken:'2007-10-20 14:22:55', utcOffset:'+02:00', width:2048,height:1536,
  station:{...registration.east.station,source:'https://commons.wikimedia.org/wiki/File:Choresh_2.JPG'},
  camera:{model:'Nikon COOLPIX 995',...registration.east.lens,...registration.east.pose,
    opticsSource:'https://m.dpreview.com/products/nikon/compacts/nikon_cp995/specifications'},
  controls:[{name:'Eshkol Tower',url:'https://www.openstreetmap.org/way/91057495'},
    {name:'Tower height reference',url:'https://haipo.co.il/en/item/520764'}],
  caption:{en:'Carmel woodland and the ridge, looking east',he:'חורש וקו הרכס בכרמל, מבט מזרחה'},
  registration:{en:'The photographer supplied a camera location rounded to 0.001°. The author identifies Eshkol Tower; its apex at 28.7% across and 16.7% down the original was used to estimate heading and pitch. The nominal lens field is derived from EXIF focal length and sensor dimensions.',
    he:'מיקום הצילום נמסר בידי הצלם ועוגל ל־0.001°. הצלם מזהה את מגדל אשכול: קצהו נמצא ב־28.7% מרוחב התצלום וב־16.7% מגובהו, ושימש לאומדן הכיוון וההטיה. שדה הראייה חושב לפי אורך המוקד ב־EXIF וגודל החיישן.'},
  limitations:{en:'Ten ridge points not used for the tower alignment differed by 0.45° on average (maximum 0.59°). These are image-space differences, not survey errors. Tree crowns may differ from 2007; the tower itself need not be present in the model.',
    he:'בעשר נקודות רכס שלא שימשו להתאמה למגדל נמצא הפרש זוויתי ממוצע של 0.45° ומרבי של 0.59°. אלה הפרשים בתמונה ולא שגיאות מדידה בקרקע. צמרות העצים עשויות להיראות אחרת מאשר ב־2007, והמגדל עצמו לא בהכרח מופיע במודל.'},
},{
  id:'west',title:'Nahal Galim Nature reserve 1 (6)',image:'nahal-galim.webp',author:'Hanay',
  original:'https://upload.wikimedia.org/wikipedia/commons/3/30/Nahal_Galim_Nature_reserve_1_%286%29.JPG',
  originalSha256:'85469957ad672500deb4bf1347c787d75224d82390bffc493f007f6e4432f60e',
  source:'https://commons.wikimedia.org/wiki/File:Nahal_Galim_Nature_reserve_1_(6).JPG',license:'CC BY-SA 3.0',
  licenseUrl:'https://creativecommons.org/licenses/by-sa/3.0/',taken:'2011-02-15 12:34:10',utcOffset:'+02:00',width:2592,height:1944,
  station:{...registration.west.station,source:'https://www.openstreetmap.org/node/13585747954'},
  camera:{model:'Canon PowerShot S2 IS',...registration.west.lens,...registration.west.pose,
    opticsSource:'https://global.canon/en/c-museum/product/dcc511.html'},
  controls:[],
  caption:{en:'Nahal Galim, Tirat Carmel and the Mediterranean, looking west',he:'נחל גלים, טירת כרמל והים התיכון, מבט מערבה'},
  registration:{en:'The photographer names the HaTsuk picnic site. Its mapped point represents the vicinity, not a measured tripod position or the separate cliff lookout. Heading and pitch were fitted to six points on the land–sea rim; the nominal lens field uses EXIF focal length and sensor dimensions.',
    he:'הצלמת מציינת את חניון הצוק. נקודת החניון במפה מייצגת את הסביבה, לא מיקום חצובה מדוד ולא את נקודת התצפית הנפרדת. הכיוון וההטיה נאמדו לפי שש נקודות בגבול היבשה והים. שדה הראייה חושב לפי אורך המוקד ב־EXIF וגודל החיישן.'},
  limitations:{en:'Ten unused rim points differed by about 0.15° on average (maximum 0.23°). Other stations can produce similar profiles. The photo shows haze and the aftermath of the 2010 fire; today’s trees and buildings are not historical reconstructions.',
    he:'בעשר נקודות נוספות שלא שימשו להתאמה נמצא הפרש ממוצע של כ־0.15° ומרבי של 0.23°. נקודות צילום שונות עשויות להניב פרופיל דומה. בתצלום נראים אובך ונזקי השרפה מ־2010; העצים והמבנים במודל אינם שחזור היסטורי.'},
}];

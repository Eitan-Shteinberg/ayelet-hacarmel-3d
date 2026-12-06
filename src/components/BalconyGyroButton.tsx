import { useEffect, useId, useState } from 'react';
import { Smartphone } from 'lucide-react';
import type { Language } from '../types';
import { gyroAvailable, requestBalconyGyro, stopBalconyGyro, useBalconyGyroStatus } from '../lib/balconyGyro';
import { useReducedMotion } from '../lib/devicePreferences';

const words = {
  en: { label: 'Motion look', off: 'Turn your phone to look around. Dragging returns to manual look.',
    requesting: 'Waiting for motion permission', waiting: 'Move your phone to calibrate', on: 'Motion look on · drag to take over',
    denied: 'Motion permission denied. You can still drag to look.', unavailable: 'Motion sensor unavailable. Drag to look instead.',
    reduced: 'Motion look is off because reduced motion is enabled.' },
  he: { label: 'מבט בתנועה', off: 'סובבו את הטלפון כדי להביט מסביב. גרירה מחזירה לשליטה ידנית.',
    requesting: 'ממתינים להרשאה לחיישן התנועה', waiting: 'הזיזו מעט את הטלפון לכיול', on: 'מבט בתנועה פעיל · גרירה תחזיר לשליטה ידנית',
    denied: 'אין הרשאה לחיישן התנועה. ניתן לגרור כדי להביט מסביב.', unavailable: 'חיישן התנועה אינו זמין. ניתן לגרור כדי להביט מסביב.',
    reduced: 'מבט בתנועה כבוי מפני שהוגדרה העדפה לתנועה מופחתת.' },
};
export function BalconyGyroButton({ lang }: { lang: Language }) {
  const status = useBalconyGyroStatus(s => s.status), reduced = useReducedMotion(), id = useId();
  const [explain, setExplain] = useState(false);
  const copy = words[lang], available = gyroAvailable();
  const enabled = status === 'requesting' || status === 'waiting' || status === 'on';
  const reason = reduced ? copy.reduced : !available ? copy.unavailable : copy[status];
  useEffect(() => {
    if (reduced) stopBalconyGyro();
    return () => stopBalconyGyro();
  }, [reduced]);
  return <div className="balcony-gyro">
    <button type="button" aria-pressed={enabled} aria-label={copy.label} aria-describedby={id}
      aria-disabled={!available || reduced} title={reason} onClick={() => {
        if (enabled) stopBalconyGyro();
        else if (available && !reduced) void requestBalconyGyro();
        else setExplain(v => !v);
      }}><Smartphone size={17} aria-hidden="true"/></button>
    <span id={id} role="status" className="balcony-gyro-note" data-notice={explain || ['waiting','denied','unavailable','requesting'].includes(status)}>
      {reason}
    </span>
  </div>;
}

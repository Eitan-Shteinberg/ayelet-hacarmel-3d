import { useId, useMemo, useState } from 'react';
import { MapPin, Search } from 'lucide-react';
import { explorePlaces, kindLabel, searchExplorePlaces, type ExplorePlace } from '../lib/explorePlaces';
import type { NearbyDirectory } from '../lib/nearby';
import type { Language, Project1961Data } from '../types';
import './flightDiscovery.css';

export function ExplorePlaces({ lang, directory, project, onChoose }: {
  lang: Language; directory: NearbyDirectory | null; project: Project1961Data;
  onChoose: (place: ExplorePlace) => void;
}) {
  return <PlaceSearch lang={lang} directory={directory} project={project} onChoose={onChoose}/>;
}

export function PlaceSearch({ lang, directory, project, onChoose }: {
  lang: Language; directory: NearbyDirectory | null; project?: Project1961Data;
  onChoose: (place: ExplorePlace) => void;
}) {
  const [query, setQuery] = useState('');
  const places = useMemo(() => explorePlaces(directory, project), [directory, project]);
  const rows = useMemo(() => searchExplorePlaces(places, query), [places, query]);
  const he = lang === 'he', listId = useId();
  return <section className="explore-places" dir={he ? 'rtl' : 'ltr'} lang={lang} aria-label={he ? 'מדריך המקומות' : 'Place directory'}>
    <label className="explore-search"><Search aria-hidden="true" size={18} />
      <input type="search" data-flight-search="" value={query} aria-controls={listId}
        aria-label={he ? 'חיפוש מקומות' : 'Search places'} placeholder={he ? 'רחוב, מקום או מגרש…' : 'Street, landmark or plot…'}
        onChange={e => setQuery(e.currentTarget.value)} />
    </label>
    {!directory && <p className="explore-quiet">{he ? 'מדריך הרחובות ונקודות הציון אינו זמין כרגע.' : 'The street and landmark directory is not available yet.'}</p>}
    <p className="explore-count" role="status">{he ? `${rows.length} תוצאות` : `${rows.length} results`}</p>
    {rows.length ? <ul id={listId} className="explore-results">{rows.map(place => <li key={place.id}>
      <button type="button" data-explore-place={place.id} onClick={() => onChoose(place)}>
        <span><strong>{place.name[lang]}</strong><small>{place.kind && kindLabel[place.kind][lang]}
          {place.restriction && ` · ${he ? 'להתמצאות בלבד' : 'Reference only'}`}</small></span><MapPin size={16} aria-hidden="true" />
      </button>
    </li>)}</ul> : <p id={listId}>{he ? 'לא נמצאו מקומות. נסו שם נוסף בעברית או באנגלית.' : 'No matches. Try another name in Hebrew or English.'}</p>}
    {directory && <small className="explore-credit" dir="auto">{directory.attribution}</small>}
  </section>;
}

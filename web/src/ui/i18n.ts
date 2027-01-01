import { CITY } from '../../../shared/city.ts';
import { LOCALE } from '../../../shared/units.ts';

export type Lang = 'en' | 'cs';

const KEY = 'lb.lang';

function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'cs' || saved === 'en') return saved;
  } catch {
    /* private mode */
  }
  if (typeof navigator !== 'undefined' && /^cs|^sk/i.test(navigator.language ?? '')) return 'cs';
  return 'en';
}

let current: Lang = detectLang();
const listeners: (() => void)[] = [];

export const getLang = (): Lang => current;
export const uiLocale = (): string => (current === 'cs' ? 'cs-CZ' : LOCALE);

export function setLang(next: Lang) {
  if (next === current) return;
  current = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* ignore */
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
    document.title = cityTitle();
  }
  for (const fn of listeners) fn();
}

export function onLang(fn: () => void) {
  listeners.push(fn);
}

if (typeof document !== 'undefined') {
  document.documentElement.lang = current;
  document.title = cityTitle();
}

const CS: Record<string, string> = {
  // Boot & status
  'Laying out the streets': 'Rozvrhuji ulice',
  'Raising the land': 'Vytvářím terén',
  'Finding everyone': 'Načítám živá data',
  'The city files could not be loaded. Retrying shortly.': 'Soubory města se nepodařilo načíst. Zkusím to znovu.',
  Close: 'Zavřít',
  'source not responding': 'zdroj neodpovídá',

  // Title & masthead
  'Living Prague': 'Živá Praha',
  Details: 'Podrobnosti',
  Tools: 'Nástroje',
  'Data sources': 'Zdroje dat',
  'City activity': 'Dění ve městě',
  'Search  /': 'Hledat  /',
  'Layers  L': 'Vrstvy  L',
  'Places & saved views  P': 'Místa a pohledy  P',
  'Time of day & playback  T': 'Čas a historie  T',
  'Ambient mode  M': 'Klidový režim  M',
  Settings: 'Nastavení',
  'About  ?': 'O aplikaci  ?',
  Language: 'Jazyk',
  'Reconnecting…': 'Obnovuji spojení…',
  'Nothing notable right now.': 'Právě se neděje nic mimořádného.',
  'Underground view': 'Pohled do podzemí',
  'Surface view': 'Povrchový pohled',
  'Coincidence in the data': 'Souběh v datech',
  Inferred: 'Odvozeno',
  'No longer reporting.': 'Objekt již neposílá data.',

  // Basis & status
  Observed: 'Naměřeno',
  Estimated: 'Odhad',
  'Scheduled, not confirmed': 'Podle jízdního řádu',
  'Historical record': 'Historický záznam',
  Simulated: 'Simulováno',
  'Next stop': 'Příští zastávka',
  'Stopped at': 'Ve stanici',
  'Arriving at': 'Přijíždí do',
  empty: 'prázdné',
  'many seats': 'mnoho míst',
  'few seats': 'málo míst',
  'standing room': 'k stání',
  packed: 'plné',
  full: 'plné',
  'not boarding': 'nenastupuje se',

  // Compass
  north: 'severní',
  northeast: 'severovýchodní',
  east: 'východní',
  southeast: 'jihovýchodní',
  south: 'jižní',
  southwest: 'jihozápadní',
  west: 'západní',
  northwest: 'severozápadní',

  // Weather labels
  Clear: 'Jasno',
  'Mostly clear': 'Skoro jasno',
  'Partly cloudy': 'Polojasno',
  Cloudy: 'Oblačno',
  Overcast: 'Zataženo',
  Fog: 'Mlha',
  Mist: 'Kouřmo',
  'Light rain': 'Slabý déšť',
  Rain: 'Déšť',
  'Heavy rain': 'Silný déšť',
  Drizzle: 'Mrholení',
  Showers: 'Přeháňky',
  Snow: 'Sněžení',
  'Light snow': 'Slabé sněžení',
  'Heavy snow': 'Silné sněžení',
  Thunderstorm: 'Bouřka',
  Windy: 'Větrno',

  // Vehicle & entity kinds
  Subway: 'Metro',
  Trolley: 'Tramvaj',
  'Commuter rail': 'Příměstský vlak',
  Bus: 'Autobus',
  Ferry: 'Přívoz',
  Shuttle: 'Kyvadlová doprava',
  Aircraft: 'Letadlo',
  Helicopter: 'Vrtulník',
  Vessel: 'Plavidlo',
  Station: 'Stanice',
  Venue: 'Místo',
  Building: 'Budova',
  Street: 'Ulice',
  Neighborhood: 'Čtvrť',
  Park: 'Park',
  Museum: 'Muzeum',
  Theater: 'Divadlo',
  Library: 'Knihovna',
  University: 'Univerzita',
  Hospital: 'Nemocnice',
  Stadium: 'Stadion',
  Airport: 'Letiště',
  Monument: 'Památka',
  Memorial: 'Památník',
  Castle: 'Hrad / zámek',
  'Place of worship': 'Kostel / chrám',
  Hotel: 'Hotel',
  Attraction: 'Zajímavost',
  Hill: 'Vrch',
  Water: 'Voda',
  'City or town hall': 'Radnice',

  // Event kinds
  '311 request': 'Hlášení občanů',
  'Weather alert': 'Výstraha počasí',
  'Transit alert': 'Mimořádnost v dopravě',
  'Road closure': 'Uzavírka',
  Construction: 'Stavební práce',
  'Public works': 'Veřejné práce',
  Traffic: 'Doprava',
  Flood: 'Povodeň',
  Earthquake: 'Zemětřesení',
  'Air quality': 'Kvalita ovzduší',
  Wildlife: 'Příroda',
  Sports: 'Sport',
  Concert: 'Koncert',
  Festival: 'Festival',
  Market: 'Trh',
  'Satellite pass': 'Přelet satelitu',
  Astronomy: 'Astronomie',
  'Elevator outage': 'Výpadek výtahu',
  'Emergency alert': 'Nouzová výstraha',
  'Flight delay': 'Zpoždění letu',
  'Power outage': 'Výpadek elektřiny',
  'Water main': 'Havárie vody',
  'Crime report': 'Bezpečnostní hlášení',
  'Fire report': 'Hasičský zásah',
  Crash: 'Dopravní nehoda',

  // Card rows & actions
  Route: 'Trasa',
  Altitude: 'Výška',
  'On the ground': 'Na zemi',
  Speed: 'Rychlost',
  Heading: 'Kurz',
  Callsign: 'Volací znak',
  Status: 'Stav',
  Destination: 'Cíl',
  Length: 'Délka',
  Toward: 'Směr',
  Stop: 'Zastávka',
  Crowding: 'Obsazenost',
  Car: 'Vůz',
  Train: 'Vlak',
  Position: 'Poloha',
  Underground: 'V podzemí',
  Bikes: 'Kola',
  'Open docks': 'Volná místa',
  Accessible: 'Bezbariérová',
  Yes: 'Ano',
  No: 'Ne',
  Follow: 'Sledovat',
  'Stop following': 'Přestat sledovat',
  'Closed for reconstruction': 'Uzavřena z důvodu rekonstrukce',
  'Ride along': 'Jet s vozem',
  Riding: 'Jedete',
  More: 'Více',
  'Go there': 'Přejít',
  'Follow from just behind, turning as it turns': 'Sledovat zblízka zezadu a otáčet se s vozidlem',
  Back: 'Zpět',
  Next: 'Další',
  End: 'Konec',
  'No narration for this stop': 'Pro tuto zastávku není komentář',
  'Move on when the narration ends': 'Po skončení komentáře pokračovat dále',
  'More about this place': 'Více o tomto místě',
  'More to find': 'Co dalšího najít',
  'Show buildings that are approved or rising': 'Zobrazit schválené a rozestavěné budovy',
  'Graphics in use': 'Použitá grafika',
  Scheduled: 'Jízdní řád',
  Historical: 'Historické',
  When: 'Kdy',
  Where: 'Kde',
  Location: 'Poloha',
  'Approximate by design': 'Přibližná poloha',
  Source: 'Zdroj',
  now: 'teď',
  Departures: 'Odjezdy',
  'No departures predicted.': 'Žádné plánované odjezdy.',
  'Timetable only': 'Pouze jízdní řád',
  Predicted: 'Živý odhad',
  'On here': 'Právě zde',
  Nearby: 'V okolí',
  'Based on': 'Na základě',
  'Observed fact': 'Naměřený údaj',
  'Correlation: these happened together. One may not have caused the other':
    'Souběh: nastalo současně, jedno nemusí být příčinou druhého',
  'Inferred explanation: a plausible guess, not a reported fact':
    'Odvozené vysvětlení: pravděpodobný souvis, nikoli nahlášený fakt',

  // Building cards & Wikipedia
  Height: 'Výška',
  Ground: 'Terén',
  Address: 'Adresa',
  Built: 'Postaveno',
  Use: 'Využití',
  Type: 'Typ',
  Floors: 'Podlaží',
  'Floor area': 'Podlahová plocha',
  Rooms: 'Pokoje',
  Walls: 'Zdivo',
  Heating: 'Vytápění',
  Ownership: 'Vlastnictví',
  Owner: 'Vlastník',
  History: 'Historie',
  Landmark: 'Památka',
  Inventory: 'Památkový záznam',
  'Inventory record': 'Záznam v katalogu',
  By: 'Autor',
  Listed: 'Ochrana',
  Plans: 'Plány',
  'Energy and plans': 'Energie a plány',
  'From Wikipedia': 'Z Wikipedie',
  'On Wikimedia Commons': 'Na Wikimedia Commons',
  Picture: 'Foto',
  'A published record of the past, delayed and generalized. It is not an active emergency.':
    'Zveřejněný zpětný záznam. Nejde o aktuální mimořádnou událost.',

  // Building uses (from records.py)
  Apartments: 'Bytový dům',
  Residential: 'Obytný dům',
  House: 'Rodinný dům',
  'Detached house': 'Rodinný dům',
  'Semi-detached house': 'Dvojdům',
  'Row house': 'Řadový dům',
  Dormitory: 'Kolej / ubytovna',
  Commercial: 'Komerční budova',
  Retail: 'Obchodní budova',
  Office: 'Kancelářská budova',
  Industrial: 'Průmyslový objekt',
  Warehouse: 'Sklad',
  School: 'Škola',
  Kindergarten: 'Mateřská škola',
  College: 'Vyšší odborná škola',
  'Civic building': 'Veřejná budova',
  'Public building': 'Veřejná budova',
  Government: 'Úřad',
  Church: 'Kostel',
  Cathedral: 'Katedrála',
  Chapel: 'Kaple',
  Synagogue: 'Synagoga',
  Monastery: 'Klášter',
  Temple: 'Chrám',
  Palace: 'Palác',
  Theatre: 'Divadlo',
  'Railway station': 'Železniční stanice',
  'Transit station': 'Dopravní stanice',
  'Sports hall': 'Sportovní hala',
  'Sports centre': 'Sportovní centrum',
  Tower: 'Věž',
  'Water tower': 'Vodárenská věž',
  'Fire station': 'Hasičská stanice',
  Garage: 'Garáž',
  Garages: 'Garáže',
  'Parking garage': 'Parkovací dům',
  'Town hall': 'Radnice',
  Courthouse: 'Soud',
  Embassy: 'Velvyslanectví',
  Brewery: 'Pivovar',
  Factory: 'Továrna',
  Cinema: 'Kino',
  'Concert hall': 'Koncertní sál',
  'Lookout tower': 'Rozhledna',
  'Historic tower': 'Historická věž',
  'City gate': 'Městská brána',
  Fortress: 'Pevnost',
  Ruins: 'Zřícenina',

  // Layers drawer & groups
  Layers: 'Vrstvy',
  'Clear all': 'Skrýt vše',
  All: 'Vše',
  Moving: 'Doprava',
  'Harbor & sky': 'Řeka a obloha',
  Streets: 'Ulice',
  'City life': 'Život ve městě',
  Nature: 'Příroda',
  'Under the city': 'Pod městem',
  World: 'Svět',
  View: 'Zobrazení',
  Names: 'Popisky',
  Trails: 'Stopy',
  'Plain model': 'Jednoduchý model',
  'Subway & trolleys': 'Metro a tramvaje',
  'Commuter rail & Amtrak': 'Příměstské vlaky (S)',
  'Buses & shuttles': 'Autobusy a trolejbusy',
  'Ferries & vessels': 'Přívozy a lodě',
  'Ambient traffic': 'Okolní provoz',
  Stations: 'Stanice a nádraží',
  'Transit alerts': 'Mimořádnosti PID',
  'Groundwater wells': 'Podzemní vody',
  'Buoys, tides & currents': 'Vodočty a řeky',
  'Notices to mariners': 'Plavební zprávy',
  'Sky & satellites': 'Obloha a satelity',
  'Weather alerts': 'Výstrahy ČHMÚ',
  Clouds: 'Oblačnost',
  'Precipitation radar': 'Radar srážek',
  'Public webcams': 'Webkamery',
  'Closures & incidents': 'Uzavírky a události',
  'Observed road speeds': 'Rychlost provozu',
  'Street work & construction': 'Výluky a opravy',
  'Nextbike stations': 'Stanice nextbike',
  'Bike share docks': 'Sdílená kola',
  'EV charging & parking': 'Parkoviště P+R a nabíjení',
  'Past crashes': 'Historie nehod',
  'Bike & traffic counters': 'Cyklosčítače',
  'Games & matches': 'Sportovní zápasy',
  'Concerts, theater & film': 'Koncerty, divadlo a film',
  'Museums, talks & campus': 'Muzea a přednášky',
  'Neighborhood events & markets': 'Akce a trhy',
  Venues: 'Kulturní místa a stadiony',
  'Public art': 'Umění ve veřejném prostoru',
  '311 requests': 'Hlášení občanů',
  'Development & permits': 'Stavební záměry',
  'Public meetings': 'Veřejná jednání',
  'Outages & water mains': 'Výpadky a havárie',
  'Published safety reports': 'Bezpečnostní hlášení',
  'Wildlife sightings': 'Pozorování přírody',
  'Weather & environment sensors': 'Ovzduší a meteorologie',
  'Internet & radio': 'Internet a rádio',
  simulated: 'simulováno',
  historical: 'historické',
  modelled: 'modelováno',
  barriers: 'bariéry',
  underground: 'podzemí',

  // Prague baked overlays
  'Vltava flood line (Q20 · 20-year)': 'Záplavové území Vltavy (Q20 · 20letá voda)',
  'Vltava flood line (Q100 · 100-year)': 'Záplavové území Vltavy (Q100 · 100letá voda)',
  'Vltava flood line (2002 flood · Q2002)': 'Povodeň 2002 (Q2002)',
  'Flood protection barriers (PPO)': 'Protipovodňová ochrana (PPO)',
  'Road tunnels (Blanka, Strahov, Mrázovka)': 'Silniční tunely (Blanka, Strahov, Mrázovka)',
  'Metro & rail tunnels': 'Tunely metra a železnice',

  // Search
  'A place, route, flight, vessel or event': 'Místo, linka, let, loď nebo událost',
  'No match.': 'Nic nenalezeno.',

  // Places & views
  Views: 'Pohledy',
  Saved: 'Uložené',
  'Save this view': 'Uložit tento pohled',
  'None yet.': 'Zatím žádné.',
  Neighborhoods: 'Čtvrti',
  Tours: 'Prohlídky',
  'Old Town & Charles Bridge': 'Staré Město a Karlův most',
  'Prague Castle': 'Pražský hrad',
  'Old Town Square': 'Staroměstské náměstí',
  'Wenceslas Square': 'Václavské náměstí',
  'Vinohrady & Žižkov': 'Vinohrady a Žižkov',
  'Smíchov & Anděl': 'Smíchov a Anděl',
  'Letná & Holešovice': 'Letná a Holešovice',
  'Václav Havel Airport': 'Letiště Václava Havla',
  'Whole city': 'Celá Praha',

  // Time panel
  Light: 'Světlo',
  'Real time': 'Reálný čas',
  'Preview: lighting only. Vehicles and events stay live.':
    'Náhled pouze osvětlení. Doprava a události zůstávají živé.',
  'Season & weather preview': 'Náhled ročního období a počasí',
  Actual: 'Skutečné',
  Spring: 'Jaro',
  Summer: 'Léto',
  Autumn: 'Podzim',
  Playback: 'Záznam historie',
  Live: 'Živě',
  '30 min ago': 'Před 30 min',
  '2 h ago': 'Před 2 h',
  '12 h ago': 'Před 12 h',
  Start: 'Začátek',
  'History is recording; check back in a few minutes.': 'Historie se nahrává; zkuste to za pár minut.',
  'Back to now': 'Zpět na teď',
  'The city in a year': 'Město v čase',
  Today: 'Dnes',
  'To come': 'Budoucnost',
  'Historical map on the ground': 'Historická mapa na zemi',
  'The ground in the past': 'Historické mapy a letecké snímky',
  'Air photograph': 'Letecký snímek',
  'No earlier maps cover the place in view.': 'Pro toto místo nejsou k dispozici starší mapy.',
  'Buildings standing in this year': 'Budovy stojící v tomto roce',
  'No map of that time for the place in view': 'Pro toto místo chybí mapa z dané doby',
  'Back to today': 'Zpět do současnosti',
  'The city to come': 'Budoucí výstavba',

  // Sources panel
  'Filter sources': 'Filtrovat zdroje',
  'The source registry could not be loaded.': 'Nepodařilo se načíst seznam zdrojů.',
  Provider: 'Poskytovatel',
  Class: 'Typ',
  'Newest data': 'Nejnovější data',
  Response: 'Odezva',
  Reliability: 'Spolehlivost',
  Updates: 'Aktualizace',
  Access: 'Přístup',
  Limits: 'Limity',
  License: 'Licence',
  Tested: 'Ověřeno',
  Caveats: 'Poznámky',
  'To activate': 'Aktivace',
  Documentation: 'Dokumentace',
  'needs key': 'vyžaduje klíč',
  baked: 'zapečeno',

  // Settings panel
  Rendering: 'Vykreslování',
  Auto: 'Automaticky',
  High: 'Vysoká',
  Medium: 'Střední',
  Low: 'Nízká',
  Lightest: 'Nejlehčí',
  'Miniature focus': 'Efekt miniatury (tilt-shift)',
  Notifications: 'Oznámení',
  'Notifications cover severe weather, emergency alerts and major disruptions while this tab is open.':
    'Oznámení upozorňují na silné výstrahy počasí a velké dopravní mimořádnosti, dokud je karta otevřená.',
  'Auto ambient mode': 'Automatický klidový režim',
  Off: 'Vypnuto',
  'Automatically enters ambient mode after inactivity.': 'Při nečinnosti automaticky přepne do klidového režimu.',
  Controls: 'Ovládání',
  Drag: 'Tažení myší',
  Pan: 'Posun mapy',
  'Right-drag': 'Pravé tlačítko',
  'Rotate and tilt': 'Otáčení a náklon',
  'Scroll, pinch': 'Kolečko / prsty',
  Zoom: 'Přiblížení',
  Move: 'Pohyb',
  'Turn, tilt': 'Otáčení, náklon',
  'Face north': 'Otočit na sever',
  'Ambient mode': 'Klidový režim',
  'Hide interface': 'Skrýt rozhraní',
  Search: 'Hledat',

  // About & Welcome
  About: 'O aplikaci',
  'How it knows': 'Odkud bere data',
  Sources: 'Zdroje',
  'All sources and their status': 'Všechny zdroje a jejich stav',
  'Getting around': 'Ovládání',
  'Independent experiment': 'Nezávislý experiment',
  'Who made this': 'Autoři',
  Explore: 'Prozkoumat',
  Welcome: 'Vítejte',
  Subscribe: 'Odebírat',
  'Street cars are simulated.': 'Auta v ulicích jsou simulována.',
  'Drag to move, right-drag to turn and tilt, scroll to zoom.':
    'Tažením posouváte mapu, pravým tlačítkem otáčíte a nakláníte, kolečkem přibližujete.',
  'Drag to move, pinch to zoom, two fingers to turn and tilt.':
    'Tažením posouváte mapu, sevřením prstů přibližujete, dvěma prsty otáčíte a nakláníte.',
  'Click anything to see its source and age.': 'Kliknutím na libovolný objekt zobrazíte jeho zdroj a stáří dat.',
  observed: 'naměřeno',
  estimated: 'odhad',
  scheduled: 'jízdní řád',
  simulated_word: 'simulováno',
  'reported by a vehicle, sensor or agency': 'nahlášeno vozidlem, senzorem nebo úřadem',
  'worked out from observations': 'vypočteno z měření',
  'published, not confirmed': 'zveřejněný jízdní řád, nepotvrzeno',
  'a record of something over': 'archivovaný záznam minulé události',
  'street cars, lit windows, some street lamps': 'auta v ulicích, rozsvícená okna, část lamp',
  // Walking routes & location
  'Show where I am': 'Ukázat, kde jsem',
  'Walk here': 'Trasa sem pěšky',
  'Finding you…': 'Zjišťuji vaši polohu…',
  'Planning the walk…': 'Plánuji trasu…',
  'Start walking': 'Vyrazit',
  'End route': 'Ukončit trasu',
  'Back to me': 'Zpět na mě',
  'Try again': 'Zkusit znovu',
  'From the map centre': 'Ze středu mapy',
  'Preview only: your location is not used.': 'Jen náhled: vaše poloha se nepoužívá.',
  'You have arrived': 'Jste v cíli',
  'Destination ahead': 'Cíl je před vámi',
  'Looking for a new way…': 'Hledám jinou cestu…',
  'Location is blocked for this site. Allow it in the browser’s site settings, then try again.':
    'Poloha je pro tento web zakázaná. Povolte ji v nastavení webu v prohlížeči a zkuste to znovu.',
  'Your location could not be found. Check that location services are on.':
    'Polohu se nepodařilo zjistit. Zkontrolujte, zda máte zapnuté určování polohy.',
  'Finding your location took too long.': 'Zjištění polohy trvalo příliš dlouho.',
  'Location needs a secure (https) connection.': 'Určení polohy vyžaduje zabezpečené připojení (https).',
  'This browser cannot share its location.': 'Tento prohlížeč neumí sdílet polohu.',
  'You seem to be outside the model of the city.': 'Zdá se, že jste mimo model města.',
  'No walking route was found.': 'Pěší trasu se nepodařilo najít.',
  'Routes are unavailable right now.': 'Plánování tras teď není k dispozici.',
  'Too many requests. Wait a moment.': 'Příliš mnoho požadavků. Chvíli počkejte.',
  'Not for navigation in traffic: look up, not at the screen.':
    'Nejde o navigaci do provozu: dívejte se kolem sebe, ne do displeje.',
  Walking: 'Pěšky',
  'to go': 'zbývá',

  // Safety heatmap layer, filter bar & cell card
  'Safety heatmap': 'Bezpečnostní mapa',
  'Safety heatmap filters': 'Filtry bezpečnostní mapy',
  'Crime & safety overview': 'Přehled kriminality a bezpečnosti',
  'Crime cell': 'Buňka kriminality',
  'Harm Index': 'Index škod',
  'Per 1,000': 'Na 1 000 obyv.',
  'Raw count': 'Počet případů',
  Metric: 'Metrika',
  'Severity-weighted score': 'Skóre vážené závažností',
  'Harm Index per 1,000 residents (smoothed)': 'Index škod na 1 000 obyvatel (vyhlazený)',
  'Unweighted incident count': 'Nevážený počet případů',
  Preset: 'Předvolba',
  'Crimes (excl. minor)': 'Trestná činnost (bez přestupků)',
  'All incidents': 'Všechny případy',
  'Property & theft': 'Majetek a krádeže',
  'Violent & safety': 'Násilí a bezpečnost',
  'Minor offenses': 'Přestupky',
  Categories: 'Kategorie',
  'Offense classes': 'Druhy trestné činnosti',
  'Show filters': 'Zobrazit filtry',
  'Hide filters': 'Skrýt filtry',
  'Show categories': 'Zobrazit kategorie',
  'Hide categories': 'Skrýt kategorie',
  Lower: 'Nižší',
  Higher: 'Vyšší',
  'statistical overview': 'statistický přehled',
  'Statistical overview of reported incidents, not live safety guidance.':
    'Statistický přehled nahlášených případů, nejde o aktuální bezpečnostní doporučení.',
  'Residents (est.)': 'Obyvatelé (odhad)',
  'Uninhabited or outside city': 'Neobydlené nebo mimo město',
  'Reported incidents': 'Nahlášené případy',
  'Per 1,000 residents': 'Na 1 000 obyvatel',
  'Harm Index per 1,000': 'Index škod na 1 000',
  'In selection': 'Ve výběru',
  Percentile: 'Percentil',
  '6-month trend': 'Trend za 6 měsíců',
  'By offense': 'Podrobný rozpis',
  'No incidents in this selection.': 'V této volbě nejsou žádné případy.',

  // Noise map, Land prices & Livability heatmaps
  'Noise map': 'Hluková mapa',
  'Land prices': 'Ceny pozemků',
  'Livability index': 'Index obyvatelnosti',
  'Noise map filters': 'Filtry hlukové mapy',
  'Land price filters': 'Filtry cen pozemků',
  'Livability filters': 'Filtry indexu obyvatelnosti',
  'Noise mode': 'Režim hluku',
  Overlays: 'Překryvy',
  'Day (6–22)': 'Den (6–22)',
  'Night (22–6)': 'Noc (22–6)',
  Peak: 'Špička',
  'Airport noise zones': 'Letištní hlukové zóny',
  'Quiet areas': 'Tiché oblasti',
  'Low noise': 'Nízký hluk',
  'Very loud': 'Velmi hlasité',
  'Strategic noise map, not live measurements.': 'Strategická hluková mapa, nejde o živá měření.',
  'Noise data': 'Hluková data',
  'Land price data': 'Data o cenách pozemků',
  'Price / m² (log)': 'Cena / m² (log)',
  'vs. city median': 'vs. medián města',
  CZK: 'Kč',
  'Building-plot valuations, not asking prices or appraisals.':
    'Ocenění stavebních pozemků, nejde o nabídkové ceny ani odhad.',
  'Unvalued land': 'Neoceněná plocha',
  'Not zoned for building': 'Nestavební pozemek',
  'Parks, forests, roads, railways, or other non-building land are not assigned a building-plot price.':
    'Parky, lesy, silnice, železnice ani jiné nestavební pozemky nemají v cenové mapě stavební cenu.',
  'Adjust weights': 'Upravit váhy',
  Balanced: 'Vyvážené',
  'Quiet & safe': 'Klidné a bezpečné',
  'Value for money': 'Nejlepší poměr ceny',
  Safety: 'Bezpečnost',
  Quietness: 'Klid',
  Affordability: 'Dostupnost',
  Unavailable: 'Nedostupné',
  'Less livable': 'Méně obyvatelné',
  'More livable': 'Více obyvatelné',
  'Composite of available layers': 'Složený index dostupných vrstev',
  'Weighted local index for comparison only; missing factors are renormalized.':
    'Vážený místní index jen pro srovnání; chybějící faktory se přepočítají.',
  'Noise overview': 'Přehled hluku',
  Day: 'Den',
  Night: 'Noc',
  'Noise level': 'Hladina hluku',
  Quiet: 'Klidné',
  Moderate: 'Mírné',
  Elevated: 'Zvýšené',
  Loud: 'Hlasité',
  'Airport noise zone': 'Letištní hluková zóna',
  'Quiet area': 'Tichá oblast',
  'Land value': 'Hodnota pozemku',
  Price: 'Cena',
  'City median': 'Medián města',
  'Valuation year': 'Rok ocenění',
  'No data': 'Bez dat',
  'Livability score': 'Skóre obyvatelnosti',

  // Free camera & controls mode
  'Camera & controls (beta)  F / G': 'Kamera a ovládání (beta)  F / G',
  'Camera & controls (beta)': 'Kamera a ovládání (beta)',
  'Camera mode': 'Režim kamery',
  Orbit: 'Orbita',
  Fly: 'Let',
  Walk: 'Chůze',
  'Drop to street here': 'Sestoupit na ulici zde',
  'Mouse look (Pointer Lock)': 'Rozhlížení myší (Pointer Lock)',
  'Field of view': 'Zorné pole (FOV)',
  'Movement speed': 'Rychlost pohybu',
  'Mouse sensitivity': 'Citlivost myši',
  'Building collisions': 'Kolize s budovami',
  'Head bob': 'Pohupování při chůzi',
  'Free-camera controls': 'Ovládání volné kamery',
  'Look around': 'Rozhlížení',
  'Sprint / Boost': 'Běh / Zrychlení',
  'Up / Down / Jump': 'Nahoru / Dolů / Skok',
  'Fly / Walk mode': 'Režim Let / Chůze',
  'Back to orbit': 'Zpět na orbitu',
  'Fly mode': 'Režim letu',
  'Walk mode': 'Režim chůze',
  'Orbit mode': 'Orbitální režim',
};

/** Translate a UI string into the active language (identity in English). */
export function t(s: string): string {
  if (current === 'en') return s;
  return CS[s] ?? s;
}

/** Offense classes are published in Czech; show them in Czech always, and in English in EN mode. */
const CRIME_CLASS_EN: Record<string, string> = {
  Přestupky: 'Minor offenses',
  'Jiná majetková': 'Other property',
  Krádeže: 'Theft',
  'Krádeže vloupáním': 'Burglary',
  Podvody: 'Fraud',
  'Obecně nebezpečná': 'Public endangerment',
  Násilná: 'Violent crimes',
  Toxikománie: 'Drug offenses',
  'Dopravní nehody': 'Traffic accidents',
  'Požáry výbuchy': 'Fires & explosions',
  Extremismus: 'Extremism',
  Zbraně: 'Weapons',
};

/** Localized label for one of the 12 baked offense classes. */
export function crimeClassLabel(raw: string): string {
  return current === 'en' ? (CRIME_CLASS_EN[raw] ?? raw) : raw;
}

/**
 * Land-price unit derived from `PriceData.currency`, so any city's dataset is labelled correctly:
 * CZK → localized currency code (`Kč` in Czech, `CZK` in English) + `/m²`; other currencies verbatim.
 */
export function priceUnit(currency: string | undefined): string {
  const code = (currency ?? '').trim();
  if (!code) return '';
  return `${code === 'CZK' ? t('CZK') : code}/m²`;
}

/** Localized city title (e.g. Living Prague -> Živá Praha in Czech). */
export function cityTitle(): string {
  if (current === 'cs' && CITY.id === 'prague') return 'Živá Praha';
  return CITY.title;
}

/** Localized Prague search hint. */
export function searchHint(): string {
  if (current === 'cs' && CITY.id === 'prague')
    return 'Zkuste „Pražský hrad“, „Karlův most“, „Vltava“, „LKPR“ nebo „Můstek“.';
  return CITY.text?.searchHint ?? t('A place, route, flight, vessel or event');
}

/** Localized about blurb. */
export function aboutLead(): string {
  if (current === 'cs' && CITY.id === 'prague') {
    return 'Živá 3D miniatura Prahy poháněná reálnými daty města. Metro, tramvaje, autobusy, přívozy i letadla se pohybují podle aktuální polohy; slunce, počasí a hladina Vltavy odpovídají skutečnosti.';
  }
  return `${CITY.description} The trains, buses, ferries and planes are real and moving where they were last reported, a few seconds behind. The sun, tide and weather follow the real ones.`;
}

export function buildingCoreNote(): string {
  if (current === 'cs' && CITY.id === 'prague') return 'Tvar budov: Oficiální 3D model Prahy (© IPR Praha, CC BY 4.0).';
  return CITY.text?.buildingCore ?? '';
}

export function buildingRestNote(): string {
  if (current === 'cs' && CITY.id === 'prague') return 'Okrajové části: OpenStreetMap a Overture Maps.';
  return (
    CITY.text?.buildingRest ??
    'Footprint: OpenStreetMap and Overture. Height: recorded where known, otherwise estimated from the kind of building'
  );
}

export function aboutFormNote(): string {
  if (current === 'cs' && CITY.id === 'prague')
    return 'Tvary budov v Praze pocházejí z oficiálního 3D modelu IPR Praha; barvy, okna a stromy jsou stylizované.';
  return CITY.text?.form ?? 'City form is from open map data; colors, windows and trees are stylized.';
}

export function aboutStandingNote(): string {
  if (current === 'cs' && CITY.id === 'prague')
    return 'Nezávislý experiment. Není nijak spojen s Hlavním městem Prahou, PID ani žádným poskytovatelem dat. Není určeno pro navigaci, bezpečnost ani plánování cest.';
  return (
    CITY.text?.standing ??
    'An independent experiment. Not affiliated with or endorsed by any data provider. Not for navigation, safety or travel decisions.'
  );
}

export function aboutGettingAround(touch: boolean): string {
  if (current === 'cs') {
    return touch
      ? 'Tažením posouváte mapu, sevřením prstů přibližujete, otočením prstů otáčíte a tažením dvou prstů nahoru/dolů měníte náklon. Klepněte na libovolný objekt; dvojitým klepnutím na vozidlo s ním pojedete.'
      : 'Tažením posouváte mapu, pravým tlačítkem otáčíte a nakláníte, kolečkem přibližujete. Klikněte na libovolný objekt; dvojklikem na vozidlo s ním pojedete. Klávesy: / hledání, U podzemí, M klidový režim.';
  }
  return touch
    ? 'Drag to move, pinch to zoom, twist to turn, drag two fingers up or down to tilt. Tap anything. Double-tap a vehicle to ride along.'
    : 'Drag to move, right-drag to turn and tilt, scroll to zoom. Click anything. Double-click a vehicle to ride along. Press / to search, U for underground, M for ambient mode.';
}

export function welcomeLead(touch: boolean): string {
  if (current === 'cs') {
    return (
      'Každý vlak, tramvaj, autobus, přívoz i letadlo zde odpovídá skutečnosti v reálném čase. ' +
      (touch ? 'Klepněte' : 'Klikněte') +
      ' na jakýkoli vůz a jeďte s ním.'
    );
  }
  return (
    'Every train, bus, ferry and plane here is real and moving now. ' +
    (touch ? 'Tap' : 'Click') +
    ' one to ride along.'
  );
}

export function agoPhrase(span: string): string {
  return current === 'cs' ? `před ${span}` : `${span} ago`;
}

/** Spoken form of a walking manoeuvre (OSRM type and modifier), without the street: the street is shown beside it. */
export function navPhrase(kind: string, mod?: string, exit?: number, brg?: number): string {
  const cs = current === 'cs';
  if (kind === 'arrive') return cs ? 'Cíl je před vámi' : 'Destination ahead';
  if (kind === 'depart') {
    const d =
      brg == null
        ? ''
        : (cs
            ? ['sever', 'severovýchod', 'východ', 'jihovýchod', 'jih', 'jihozápad', 'západ', 'severozápad']
            : ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
          )[Math.round((((brg % 360) + 360) % 360) / 45) % 8];
    return cs ? (d ? `Vyjděte na ${d}` : 'Vyjděte') : d ? `Head ${d}` : 'Start walking';
  }
  if (kind === 'roundabout' || kind === 'rotary' || kind === 'roundabout turn')
    return exit
      ? cs
        ? `Na kruhovém objezdu ${exit}. výjezdem`
        : `At the roundabout, take exit ${exit}`
      : cs
        ? 'Projděte kruhovým objezdem'
        : 'Go round the roundabout';
  const M: Record<string, [string, string]> = {
    left: ['Turn left', 'Odbočte vlevo'],
    right: ['Turn right', 'Odbočte vpravo'],
    'slight left': ['Bear left', 'Držte se vlevo'],
    'slight right': ['Bear right', 'Držte se vpravo'],
    'sharp left': ['Turn sharp left', 'Odbočte ostře vlevo'],
    'sharp right': ['Turn sharp right', 'Odbočte ostře vpravo'],
    straight: ['Continue straight', 'Pokračujte rovně'],
    uturn: ['Turn around', 'Otočte se'],
  };
  const m = M[mod ?? 'straight'] ?? M.straight;
  if ((kind === 'new name' || kind === 'continue') && (!mod || mod === 'straight'))
    return cs ? 'Pokračujte' : 'Continue';
  return cs ? m[1] : m[0];
}

/** 40 m, 350 m, 1.2 km, in the language in use. */
export function navDist(m: number): string {
  if (m < 950) return `${Math.max(0, Math.round(m / (m < 100 ? 5 : 10)) * (m < 100 ? 5 : 10))} m`;
  return `${(m / 1000).toLocaleString(uiLocale(), { maximumFractionDigits: m < 9950 ? 1 : 0 })} km`;
}
/** 1 min, 14 min, 1 h 05 min */
export function navTime(s: number): string {
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

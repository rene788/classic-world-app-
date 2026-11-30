import { useState } from 'react';
import { useApp } from '../ui';
import { naamVan } from './Planning';
import KpiPaneel from './OverzichtDetail';
import { EXTERN_TE_LANG, UITL, carCost, carLabel, carName, daysSince, eur, fmtD, hrs, periodRange, plusDays, sum, today, opVoorraad, isCons, reserveringVerlopen, isGereserveerd } from '../lib';

// ---------- Signalen: wat vraagt aandacht, ingedeeld per afdeling ----------
// groep: verkoop | werkplaats | admin. lvl: bad (rood) > warn (oranje) > info.
export function maakSignalen(d, { go, beheerder }) {
  const sig = [];
  const t = today();
  const wacht = d.uren.filter((h) => h.status === 'ingediend').length;
  const laat = d.taken.filter((x) => !x.klaar && x.deadline && x.deadline < t && (!x.auto_id || (d.autoById[x.auto_id] && opVoorraad(d.autoById[x.auto_id]))));
  const vsOpen = d.voorstellen.filter((x) => x.voorstel === 'open').length;
  if (laat.length) sig.push({ groep: 'werkplaats', lvl: 'bad', go: () => go('planning'), t: `${laat.length} ta${laat.length > 1 ? 'ken zijn' : 'ak is'} over de datum`, s: 'Bekijk ze bij Planning' });
  if (vsOpen) sig.push({ groep: 'werkplaats', lvl: 'warn', go: () => go('planning'), t: `${vsOpen} voorstel${vsOpen > 1 ? 'len' : ''} van monteurs wacht${vsOpen > 1 ? 'en' : ''} op akkoord`, s: 'Keur goed of wijs af bij Planning' });
  d.autos.filter(reserveringVerlopen).forEach((c) => sig.push({ groep: 'verkoop', lvl: 'warn', car: c.id, t: `Reservering verlopen: ${carLabel(c)}`, s: `Was gereserveerd tot ${fmtD(c.gereserveerd_tot)}. Verlengen, opheffen of verkocht?` }));
  if (beheerder && wacht) sig.push({ groep: 'admin', lvl: 'warn', go: () => go('uren'), t: `${wacht} urenregel${wacht > 1 ? 's wachten' : ' wacht'} op goedkeuring`, s: 'Keur ze goed bij Uren' });
  for (const c of d.autos) {
    if (c.status === 'verkocht') {
      const al = d.afleverlijst.filter((x) => x.auto_id === c.id);
      const dn = al.filter((x) => x.klaar).length;
      if (al.length && dn < al.length) sig.push({ groep: 'verkoop', lvl: 'warn', car: c.id, t: `Afleverlijst nog niet af: ${carLabel(c)}`, s: `${dn} van ${al.length} punten gedaan` });
      if (isCons(c) && !(d.finByAuto[c.id] || {}).cons_afgerekend) sig.push({ groep: 'admin', lvl: 'bad', car: c.id, t: `Afrekenen met eigenaar: ${carLabel(c)}`, s: 'Consignatie verkocht. Vink "afgerekend" aan in het dossier als het geld is overgemaakt.' });
      continue;
    }
    if (c.status === 'geannuleerd') continue;
    const ct = isCons(c) && (d.finByAuto[c.id] || {}).cons_tot;
    if (ct && ct <= plusDays(14)) sig.push({ groep: 'verkoop', lvl: ct < t ? 'bad' : 'warn', car: c.id, t: `Consignatie ${ct < t ? 'verlopen' : 'loopt af'}: ${carLabel(c)}`, s: `Afspraak tot ${fmtD(ct)}. Verlengen of auto teruggeven?` });
    if (!c.voorraadnr) sig.push({ groep: 'admin', lvl: 'warn', car: c.id, t: `Geen voorraadnummer: ${carName(c)}`, s: 'Vul voorraad- en chassisnummer in' });
    const dg = c.status === 'onderweg' ? null : daysSince(c.datum_binnen);
    if (dg != null && dg > 90 && !isGereserveerd(c)) sig.push({ groep: 'verkoop', lvl: 'warn', car: c.id, t: `${carLabel(c)} staat al ${dg} dagen op voorraad`, s: 'Overweeg prijs of presentatie te herzien' });
    if (c.status === 'werkplaats') {
      const last = d.uren.filter((h) => h.auto_id === c.id).map((h) => h.datum).sort().pop();
      const sd = daysSince(last || c.datum_binnen);
      if (sd != null && sd > 14) sig.push({ groep: 'werkplaats', lvl: 'warn', car: c.id, t: `Geen uren op ${carLabel(c)} in ${sd} dagen`, s: last ? `Laatste uren op ${fmtD(last)}` : 'Nog nooit uren geschreven' });
    }
  }
  for (const p of d.onderdelen) {
    const c = d.autoById[p.auto_id];
    if (!c || !opVoorraad(c)) continue;
    if (p.status === 'besteld' && p.verwacht && p.verwacht < t) sig.push({ groep: 'werkplaats', lvl: 'bad', car: c.id, t: `Onderdeel te laat: ${p.onderdeel}`, s: `${carLabel(c)} · verwacht ${fmtD(p.verwacht)}` });
    else if (p.status === 'nodig') sig.push({ groep: 'werkplaats', lvl: 'info', car: c.id, t: `Nog te bestellen: ${p.onderdeel}`, s: carLabel(c) });
  }
  const om = new Set(d.autos.flatMap((c) => d.matchesForCar(c).filter((m) => !m.informed).map((m) => m.klant.id))).size;
  if (om) sig.push({ groep: 'verkoop', lvl: 'info', go: () => go('matches'), t: `${om} klant${om > 1 ? 'en' : ''} nog te informeren over een passende auto`, s: 'Bekijk de matches' });
  const order = { bad: 0, warn: 1, info: 2 };
  return sig.sort((a, b) => order[a.lvl] - order[b.lvl]);
}

// ---------- Vandaag en deze week: afspraken, werk dat vandaag af moet, aflopende reserveringen ----------
const DAG = (iso) => (iso === today() ? 'Vandaag' : iso === plusDays(1) ? 'Morgen' : new Date(iso + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }));
export function Vandaag({ metWerk = true }) {
  const { d, go, openCar, openKlant } = useApp();
  const t = today(); const week = plusDays(7);
  const items = [];
  for (const x of d.contactmomenten) {
    if (!x.afspraak || x.afspraak < t || x.afspraak > week) continue;
    const k = d.klanten.find((y) => y.id === x.klant_id); const c = d.autoById[x.auto_id];
    items.push({ k: 'a' + x.id, dag: x.afspraak, t: `${k ? k.naam : 'Klant'}: ${(UITL[x.uitkomst] || 'afspraak').toLowerCase()}${c ? ` · ${carLabel(c)}` : ''}`, klik: () => (k ? openKlant(k.id) : c && openCar(c.id)) });
  }
  for (const c of d.autos) {
    if (isGereserveerd(c) && c.gereserveerd_tot && c.gereserveerd_tot >= t && c.gereserveerd_tot <= plusDays(3)) items.push({ k: 'r' + c.id, dag: c.gereserveerd_tot, t: `Reservering loopt af: ${carLabel(c)}`, klik: () => openCar(c.id) });
  }
  if (metWerk) {
    const vandaag = d.taken.filter((x) => !x.klaar && x.deadline === t).length;
    if (vandaag) items.push({ k: 'w', dag: t, t: `${vandaag} ta${vandaag === 1 ? 'ak moet' : 'ken moeten'} vandaag klaar`, klik: () => go('planning') });
    const binnen = d.onderdelen.filter((p) => p.status === 'besteld' && p.verwacht === t).length;
    if (binnen) items.push({ k: 'o', dag: t, t: `${binnen} onderde${binnen === 1 ? 'el' : 'len'} verwacht`, klik: () => go('bestellingen') });
  }
  items.sort((a, b) => a.dag.localeCompare(b.dag));
  return (
    <section className="vd-strook" aria-label="Vandaag en deze week">
      <span className="vd-kop">Vandaag en deze week</span>
      {!items.length ? <span className="note">Geen afspraken of deadlines.</span>
        : items.slice(0, 8).map((x) => <button key={x.k} className={`vd-p${x.dag === t ? ' nu' : ''}`} onClick={x.klik}><b>{DAG(x.dag)}</b> {x.t}</button>)}
      {items.length > 8 && <span className="note">+ {items.length - 8} meer</span>}
    </section>
  );
}

// ---------- Aandacht nodig, per afdeling met de belangrijkste eerst ----------
const GROEPEN = [['verkoop', 'Verkoop'], ['werkplaats', 'Werkplaats'], ['admin', 'Administratie']];
export function Aandacht({ sig, groepen = GROEPEN.map(([k]) => k), titel = 'Aandacht nodig', per = 3 }) {
  const { openCar, openKlant } = useApp();
  const [open, setOpen] = useState(() => new Set());
  const lijst = sig.filter((s) => groepen.includes(s.groep));
  const toon = GROEPEN.filter(([k]) => groepen.includes(k)).map(([k, l]) => [k, l, lijst.filter((s) => s.groep === k)]).filter(([, , xs]) => xs.length);
  return (
    <section className="box">
      <h2>{titel} <span className="count num">{lijst.length}</span></h2>
      {!lijst.length ? <p className="note">Alles loopt. Niets dat nu aandacht vraagt.</p> : toon.map(([k, l, xs]) => (
        <div key={k} className="aand-g">
          {toon.length > 1 && <h3 className="aand-h">{l} <span className="note">{xs.length}</span></h3>}
          {(open.has(k) ? xs : xs.slice(0, per)).map((s, i) => (
            <button key={i} className={`sig ${s.lvl}`} onClick={() => (s.go ? s.go() : s.car ? openCar(s.car) : s.klant ? openKlant(s.klant) : null)}>
              <b>{s.t}</b><span>{s.s}</span>
            </button>
          ))}
          {xs.length > per && <button className="btn ghost sm" onClick={() => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; })}>{open.has(k) ? 'Minder tonen' : `Toon alle ${xs.length}`}</button>}
        </div>
      ))}
    </section>
  );
}

// ---------- Wat is er nieuw, kort: de laatste wijzigingen van collega's ----------
export function NieuwKort({ n = 5 }) {
  const { d, uid, go, openCar } = useApp();
  const ws = (d.wijzigingen || []).filter((w) => w.wie !== uid && d.autoById[w.auto_id]).slice(0, n);
  return (
    <section className="box">
      <h2>Wat is er nieuw <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => go('sinds')}>Alles ›</button></h2>
      {!ws.length ? <p className="note">Nog niets nieuws van collega&apos;s.</p> : (
        <ul className="nk">
          {ws.map((w) => (
            <li key={w.id}><button className="linkish" onClick={() => openCar(w.auto_id)}>{carLabel(d.autoById[w.auto_id])}</button>
              <span>{w.tekst}</span><small>{naamVan(d, w.wie) || 'Iemand'} · {DAG(String(w.aangemaakt).slice(0, 10))}</small></li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function Overzicht() {
  const { d, go, beheerder, klant, tabs } = useApp();
  const [kpi, setKpi] = useState(null);
  const alle = d.autos.filter(opVoorraad); // alles wat fysiek bij ons staat of onderweg is
  const stock = alle.filter((c) => !isCons(c)); // eigen voorraad
  const cons = alle.filter(isCons);
  const [ma, mb] = periodRange('maand');
  const cs = stock.map((c) => carCost(c, d));
  const sold = d.autos.filter((c) => c.status === 'verkocht' && (c.verkoopdatum || '') >= ma && (c.verkoopdatum || '') <= mb).map((c) => carCost(c, d)).filter((x) => x.verkocht);
  const onderweg = alle.filter((c) => c.status === 'onderweg');
  const geannuleerd = d.autos.filter((c) => c.status === 'geannuleerd');
  const dagen = stock.filter((c) => c.status !== 'onderweg').map((c) => daysSince(c.datum_binnen)).filter((x) => x != null);
  const gem = dagen.length ? Math.round(dagen.reduce((a, b) => a + b, 0) / dagen.length) : null;
  const urenMaand = sum(d.uren.filter((h) => h.datum >= ma && h.datum <= mb), (h) => h.uren);
  const sig = klant ? [] : maakSignalen(d, { go, beheerder });

  // Locaties: korte samenvatting, de rest staat op het tabblad Locaties
  const opLoc = alle.filter((c) => c.status !== 'onderweg');
  const locTel = d.locaties.filter((l) => l.actief && l.soort !== 'box').map((l) => ({ l, n: opLoc.filter((c) => c.locatie === l.id).length })).filter((x) => x.n || x.l.soort === 'intern');
  const boxLocs = d.locaties.filter((l) => l.actief && l.soort === 'box');
  const boxBezet = boxLocs.filter((l) => opLoc.some((c) => c.locatie === l.id) || d.boxen[l.id]).length;
  const geenLoc = opLoc.filter((c) => !c.locatie).length;
  const teLangExt = opLoc.filter((c) => d.locById[c.locatie]?.soort === 'extern' && daysSince(c.locatie_sinds || c.datum_binnen) > EXTERN_TE_LANG);

  const Kpi = ({ k, l, v, s: sub }) => (
    <button className="kpi" onClick={() => setKpi(k)} aria-haspopup="dialog">
      <span className="kpi-l"><KpiIcoon k={k} />{l}</span><span className="kpi-v num">{v}</span><small>{sub}</small><span className="kpi-m" aria-hidden="true">Bekijk ›</span>
    </button>
  );
  const locBox = (
    <section className="box">
      <h2>Locaties {boxLocs.length > 0 && <span className="count num">{boxBezet} van {boxLocs.length} boxen bezet</span>}
        {tabs.includes('locaties') && <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => go('locaties')}>Alles ›</button>}</h2>
      <div className="loc-sam">
        {locTel.map(({ l, n }) => <span key={l.id}><small>{l.naam}</small><b className="num">{n}{l.plekken ? <em> / {l.plekken}</em> : null}</b></span>)}
        {onderweg.length > 0 && <span><small>Onderweg</small><b className="num">{onderweg.length}</b></span>}
        {geenLoc > 0 && <span className="warn"><small>Geen locatie</small><b className="num">{geenLoc}</b></span>}
      </div>
      {teLangExt.length > 0 && <p className="note" style={{ margin: '8px 0 0' }}><b>{teLangExt.length}</b> auto{teLangExt.length === 1 ? ' staat' : "'s staan"} langer dan {EXTERN_TE_LANG} dagen extern.</p>}
    </section>
  );

  if (klant) return (
    <div>
      <div className="kpis kpis-4"><Kpi k="voorraad" l="Op voorraad" v={stock.length} s="auto's" /><Kpi k="uren" l="Werkuren deze maand" v={hrs(urenMaand)} s="alle medewerkers" /></div>
      {kpi && <KpiPaneel soort={kpi} onClose={() => setKpi(null)} />}
      {locBox}
    </div>
  );

  return (
    <div className="dash">
      <div className="kpis kpis-4">
        <Kpi k="voorraad" l="Op voorraad" v={stock.length} s={`${gem != null ? `gemiddeld ${gem} dagen` : "nog geen auto's"}${onderweg.length ? ` · ${onderweg.length} onderweg` : ''}${cons.length ? ` · + ${cons.length} consignatie` : ''}`} />
        <Kpi k="marge" l="Verwachte marge" v={eur(sum(cs.filter((x) => x.marge != null), (x) => x.marge)) || '€ 0'} s={`op ${eur(sum(stock, (c) => d.prijsOf(c))) || '€ 0'} aan vraagprijzen`} />
        <Kpi k="verkocht" l="Verkocht deze maand" v={eur(sum(sold, (x) => x.marge)) || '€ 0'} s={`marge op ${sold.length} auto${sold.length === 1 ? '' : "'s"}`} />
        <Kpi k="uren" l="Werkuren deze maand" v={hrs(urenMaand)} s="alle medewerkers" />
      </div>
      {kpi && <KpiPaneel soort={kpi} onClose={() => setKpi(null)} />}
      <Vandaag />
      <div className="ov">
        <Aandacht sig={sig} />
        <div className="dash-r">
          <NieuwKort />
          {locBox}
          {(onderweg.length > 0 || geannuleerd.length > 0 || cons.length > 0) && tabs.includes('financien') && (
            <section className="box dash-fin">
              <h2>Geld in het kort <button className="btn ghost sm" style={{ marginLeft: 'auto' }} onClick={() => go('financien')}>Financiën ›</button></h2>
              {onderweg.length > 0 && <p><span>Onderweg ({onderweg.length})</span><b className="num">{eur(sum(onderweg, (c) => carCost(c, d).totaal)) || '€ 0'}</b></p>}
              {cons.length > 0 && <p><span>Consignatie ({cons.length}), verwacht</span><b className="num">{eur(sum(cons.map((c) => carCost(c, d)), (x) => x.marge)) || '€ 0'}</b></p>}
              {geannuleerd.length > 0 && <p><span>Geannuleerd ({geannuleerd.length}), gemaakte kosten</span><b className="num">{eur(sum(geannuleerd, (c) => { const k = carCost(c, d); return k.kosten + k.facturen + k.arbeid; })) || '€ 0'}</b></p>}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

const KPI_IC = {
  voorraad: <><path d="M3 15l2-5a2 2 0 0 1 2-1.4h10A2 2 0 0 1 19 10l2 5v3h-2.5M5.5 18H3v-3m5.5 3h7" /><circle cx="7" cy="18" r="1.6" /><circle cx="17" cy="18" r="1.6" /></>,
  waarde: <><path d="M4 7h16v12H4z" /><path d="M4 11h16M8 15h3" /></>,
  investering: <><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>,
  marge: <><path d="M5 19L19 5" /><circle cx="7" cy="7" r="2.5" /><circle cx="17" cy="17" r="2.5" /></>,
  verkocht: <><path d="M20 12l-8 8-9-9V3h8z" /><circle cx="7.5" cy="7.5" r="1.5" /></>,
  consignatie: <><path d="M7 11V7a5 5 0 0 1 10 0v4" /><rect x="4" y="11" width="16" height="10" rx="2" /></>,
  uren: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
};
function KpiIcoon({ k }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{KPI_IC[k]}</svg>;
}

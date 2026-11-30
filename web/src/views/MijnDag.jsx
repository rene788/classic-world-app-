import { useApp } from '../ui';
import { maakSignalen, Vandaag, Aandacht, NieuwKort } from './Overzicht';

// Startpagina voor verkoop: rustig, zonder geldblokken. Alleen wat vandaag telt.
export default function MijnDag() {
  const { d, go } = useApp();
  const sig = maakSignalen(d, { go, beheerder: false });
  return (
    <div className="dash">
      <Vandaag metWerk={false} />
      <div className="ov">
        <Aandacht sig={sig} groepen={['verkoop']} titel="Voor verkoop" per={6} />
        <div className="dash-r"><NieuwKort n={6} /></div>
      </div>
    </div>
  );
}

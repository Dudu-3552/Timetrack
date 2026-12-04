import { useEffect, useRef, useState } from 'react';
import { Localizacao as Loc } from '../lib/localizacao.js';
import { useSessao, useRota } from '../contexto.jsx';
import { Cabecalho, Icone } from '../ui.jsx';

// Radar: círculo = raio permitido, ponto = onde você está
function Radar({ estado, r }) {
  const R = 68;
  let usuario = null, raio = null, alvo = null;
  if (r && r.local) {
    const lat0 = r.local.lat, lng0 = r.local.lng;
    const dx = (r.lng - lng0) * Math.cos(lat0 * Math.PI / 180) * 111320, dy = (r.lat - lat0) * 110540;
    const k = R / r.local.raio; let px = dx * k, py = dy * k; const d = Math.hypot(px, py);
    if (d > 92) { px *= 92 / d; py *= 92 / d; }
    raio = <circle className="raio" cx="100" cy="100" r={R} />;
    alvo = <circle className="alvo" cx="100" cy="100" r="3" />;
    usuario = <><circle className="usuario-halo" cx={100 + px} cy={100 - py} r="10" /><circle className="usuario" cx={100 + px} cy={100 - py} r="5" /></>;
  }
  return (
    <div id="radar" className="radar" data-estado={estado}>
      <svg viewBox="0 0 200 200" role="img" aria-label="Mapa de posição em relação ao local de trabalho">
        <defs><linearGradient id="grad-varredura" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#39ff6a" stopOpacity="0" /><stop offset="1" stopColor="#39ff6a" stopOpacity=".4" /></linearGradient></defs>
        <circle className="anel" cx="100" cy="100" r="30" /><circle className="anel" cx="100" cy="100" r="60" /><circle className="anel" cx="100" cy="100" r="90" />
        <path className="cruz" d="M100 10V190M10 100H190" />
        {estado === 'verificando' && <g className="varredura"><path d="M100 100 L100 10 A90 90 0 0 1 163.6 36.4 Z" fill="url(#grad-varredura)" /></g>}
        {raio}{alvo}{usuario}
      </svg>
    </div>
  );
}

export default function VerificacaoLocalizacao({ params }) {
  const { dados } = useSessao(), { ir } = useRota();
  const local = dados && dados.local;
  const tipo = (params && params.tipo) || (dados && dados.proximo_tipo);
  const [s, setS] = useState({ estado: 'verificando' });
  const [precisaoAtual, setPrecisaoAtual] = useState(null);
  const [n, setN] = useState(0);

  useEffect(() => {
    let vivo = true, t;
    if (!local) { setS({ estado: 'sem_local' }); return; }
    setS({ estado: 'verificando' }); setPrecisaoAtual(null);
    Loc.verificar(local, { alvo: 30, limite: 12000, aoProgresso: p => vivo && setPrecisaoAtual(Math.round(p.coords.accuracy)) })
      .then(r => {
        if (!vivo) return;
        setS({ estado: r.estado, r });
        if (r.estado === 'ok') t = setTimeout(() => vivo && ir('reconhecimento-facial', { tipo, local: r }), 1500);
      })
      .catch(e => vivo && setS({ estado: 'erro', erro: Loc.explicar(e) }));
    return () => { vivo = false; clearTimeout(t); };
  }, [n, local && local.id]); // eslint-disable-line

  const { estado, r, erro } = s;
  const voltar = () => ir('inicio');
  const imprecisa = r && r.precisao > 100;
  return (
    <section className="tela">
      <Cabecalho titulo="Verificação de localização" voltar={voltar} />
      <Radar estado={estado === 'erro' ? 'fora' : estado} r={r} />

      <div className="texto-centro">
        {estado === 'verificando' && <><h3>Verificando localização…</h3>
          <p className="suave" role="status" aria-live="polite">{precisaoAtual ? `Melhorando a precisão… (±${precisaoAtual} m)` : 'Aguarde um instante. Se o navegador pedir, permita a localização.'}</p></>}
        {estado === 'sem_local' && <><h3>Local de trabalho não definido</h3><p className="suave">A sua empresa ainda não escolheu o seu local de trabalho. Fale com o responsável.</p></>}
        {estado === 'ok' && <><h3>Localização verificada!</h3><p className="suave">Você está no local permitido. Agora vamos confirmar o seu rosto.</p></>}
        {estado === 'fora' && <><h3>Fora do local permitido</h3>
          <p className="suave">Você está a {r.distancia} m do local (limite: {r.local.raio} m){r.precisao ? `, com precisão de ±${r.precisao} m` : ''}. Aproxime-se e tente novamente.</p>
          {imprecisa && <p className="ajuda">A precisão está baixa (±{r.precisao} m). Ligar o Wi-Fi/GPS ou ir para perto de uma janela ajuda.</p>}</>}
        {estado === 'erro' && <><h3>{erro.titulo}</h3><p className="suave">{erro.texto}</p>
          {erro.passos.length > 0 && <ol className="passos-ajuda">{erro.passos.map((p, i) => <li key={i}>{p}</li>)}</ol>}</>}
      </div>

      {r && r.local && (
        <div className="cartao-local">
          <Icone n="pino" />
          <div><b>{r.local.nome}</b><p className="suave">{r.local.endereco ? r.local.endereco + ' · ' : ''}a {r.distancia} m de você</p></div>
        </div>
      )}

      {(estado === 'fora' || estado === 'erro') && <button className="botao botao-primario" type="button" onClick={() => setN(x => x + 1)}>Tentar de novo</button>}
      {estado === 'sem_local' && <button className="botao botao-primario" type="button" onClick={voltar}>Voltar ao início</button>}
    </section>
  );
}

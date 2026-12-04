// Câmera + MOLDURA do rosto. A moldura muda de cor conforme o enquadramento (o atributo data-guia é mexido
// diretamente pelo Facial a cada quadro, sem re-renderizar o React); `estado` = '' | 'analisando' | 'sucesso' | 'falha'.
// Tudo aqui tem TAMANHO FIXO (moldura, avisos, mensagem): nada se mexe de lugar quando o texto muda.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Api, dormir } from './lib/api.js';
import { Facial } from './lib/facial.js';
import { Icone, Cabecalho } from './ui.jsx';

const TEXTOS = {
  negada: { icone: 'camera-off', titulo: 'Câmera bloqueada', texto: 'Toque no cadeado ao lado do endereço, permita a câmera e tente de novo.', botao: true },
  'sem-camera': { icone: 'camera-off', titulo: 'Sem câmera', texto: 'Conecte uma câmera e tente de novo.', botao: true },
  ocupada: { icone: 'camera-off', titulo: 'Câmera em uso', texto: 'Feche outros apps que usam a câmera e tente de novo.', botao: true },
  inseguro: { icone: 'alerta', titulo: 'Conexão não segura', texto: 'A câmera só funciona em https ou http://localhost.' },
  'sem-suporte': { icone: 'alerta', titulo: 'Navegador sem suporte', texto: 'Use o Chrome, Edge, Firefox ou Safari atualizado.' },
  erro: { icone: 'camera-off', titulo: 'Câmera não ligou', texto: 'Verifique a câmera e tente de novo.', botao: true }
};

export function useCamera() {
  const videoRef = useRef(null), molduraRef = useRef(null);
  const [aviso, setAviso] = useState(null);          // null = câmera ligada; senão a chave de TEXTOS (ou 'aguardando')
  const vivo = useRef(true);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; Facial.parar(); }; }, []);

  // Liga a câmera (o navegador mostra o pedido de permissão). Devolve true se ligou.
  const ligar = useCallback(async () => {
    setAviso('aguardando');
    try {
      await Facial.camera(videoRef.current);
      if (vivo.current) setAviso(null);
      return vivo.current;
    } catch (e) {
      if (vivo.current) setAviso(e.codigo || 'erro');
      return false;
    }
  }, []);
  return { videoRef, molduraRef, aviso, ligar };
}

// Trava a rolagem da página enquanto a tela da câmera está aberta (evita o "balanço" do celular ao tocar/arrastar)
export function useTravarPagina() {
  useEffect(() => {
    document.documentElement.classList.add('travado');
    return () => document.documentElement.classList.remove('travado');
  }, []);
}

export function PainelCamera({ cam, estado = '', pequena = false, aoTentar, children }) {
  const t = cam.aviso && cam.aviso !== 'aguardando' ? (TEXTOS[cam.aviso] || TEXTOS.erro) : null;
  const [lento, setLento] = useState(false);
  useEffect(() => {
    const i = setInterval(() => setLento(Facial.metricas().ms > 800), 2500);
    return () => clearInterval(i);
  }, []);
  return (
    <div className="camera">
      <div className="camera-area">
        <div ref={cam.molduraRef} className={'moldura-rosto ' + (pequena ? 'pequena ' : '') + estado} style={t ? { visibility: 'hidden' } : undefined}>
          <div className="video-recorte"><video ref={cam.videoRef} playsInline muted /></div>
          <span className="guia-rosto" aria-hidden="true">
            <svg viewBox="0 0 100 124" preserveAspectRatio="none"><ellipse cx="50" cy="60" rx="33" ry="43" /><path d="M30 52h8M62 52h8M50 60v10" /></svg>
          </span>
          <span className="cantos" aria-hidden="true"><i /><i /><i /><i /></span>
          <span className="seta-giro" aria-hidden="true"><Icone n="esq" className="e" /><Icone n="dir" className="d" /></span>
          <span className="linha-scan" aria-hidden="true" />
          {cam.aviso === 'aguardando' && <span className="selo-camera">Permita a câmera</span>}
          {lento && !t && <span className="selo-camera">Aparelho lento. Feche outras abas.</span>}
        </div>
        {t && (
          <div className="aviso-camera bloqueio">
            <span className="aviso-icone"><Icone n={t.icone} /></span>
            <b>{t.titulo}</b>
            <p>{t.texto}</p>
            {t.botao && <button type="button" className="botao botao-primario botao-pequeno" onClick={aoTentar}>Tentar de novo</button>}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

// Etapas da verificação (Enquadrar → virar → virar → Confirmar)
export function Etapas({ etapa }) {
  const itens = [['procurando', 'Enquadrar'], ['giro1', 'Virar'], ['giro2', 'Virar'], ['confirmando', 'Confirmar']];
  const pos = itens.findIndex(([id]) => id === etapa);
  return (
    <ol className="etapas" aria-label="Etapas da verificação">
      {itens.map(([id, nome], i) => <li key={id} className={(i < pos || etapa === 'feito' ? 'feita ' : '') + (i === pos ? 'atual' : '')}>{nome}</li>)}
    </ol>
  );
}

// Três lembretes curtos, com ícone, sempre no mesmo lugar
export function Dicas({ oculos = 'fora' }) {
  const itens = [
    oculos === 'dentro' ? ['oculos', 'Com óculos'] : ['oculos', 'Sem óculos'],
    ['sol', 'Boa luz'],
    ['usuario', 'Só você']
  ];
  return (
    <ul className="dicas" aria-label="Dicas">
      {itens.map(([ic, txt]) => <li key={txt}><Icone n={ic} />{txt}</li>)}
    </ul>
  );
}

// ----------------------------------------------------------------------------------------------------------
// Tela de captura do rosto (usada no cadastro e em "Atualizar meu rosto"): só câmera, uma frase curta e um botão.
//   enviar(rostos)  → grava no servidor (lança Error com a mensagem se der problema)
//   aoErro          → nó extra mostrado quando o envio falha (ex.: voltar para corrigir os dados)
//   Quem usa óculos pode marcar "Uso óculos": são 6 capturas sem óculos + 2 de frente com óculos.
export function CapturaRosto({ titulo, voltar, enviar, rotuloBotao = 'Capturar rosto', aoErro }) {
  useTravarPagina();
  const [estado, setEstado] = useState(''), [msg, setMsg] = useState(''), [tipoMsg, setTipoMsg] = useState('');
  const [fase, setFase] = useState('inicio');             // inicio | rodada1 | trocar | rodada2 | enviando
  const [pronto, setPronto] = useState(false), [tentativa, setTentativa] = useState(0), [falhou, setFalhou] = useState('');
  const [oculos, setOculos] = useState(false);
  const [progresso, setProgresso] = useState({ i: 0, n: Facial.POSES.length });
  const cam = useCamera(), guia = useRef(null), vivoRef = useRef(true), base = useRef(null);

  const guiar = () => {
    if (guia.current) guia.current.parar();
    guia.current = Facial.guiar(cam.videoRef.current, cam.molduraRef.current, (m, t) => { setMsg(m); setTipoMsg(t === 'ok' ? 'ok' : ''); });
  };
  useEffect(() => {
    vivoRef.current = true;
    let vivo = true;
    (async () => {
      setPronto(false); setFalhou(''); setMsg('Ligando a câmera…');
      if (!(await cam.ligar()) || !vivo) { setMsg(''); return; }
      setMsg('Carregando…');
      try { await Facial.carregar(); } catch (e) { console.error(e); if (vivo) { setMsg('Não foi possível carregar. Recarregue a página.'); setTipoMsg('falha'); } return; }
      if (!vivo) return;
      guiar(); setPronto(true);
    })();
    return () => { vivo = false; vivoRef.current = false; if (guia.current) guia.current.parar(); Facial.parar(); };
  }, [tentativa]); // eslint-disable-line

  const voltarAoInicio = (mensagem) => {
    setEstado('falha'); setMsg(mensagem); setTipoMsg('falha'); setFalhou(mensagem);
    setTimeout(() => { if (vivoRef.current) { setEstado(''); setFase(base.current ? 'trocar' : 'inicio'); guiar(); } }, 1400);
  };

  const coletar = async (poses, n) => {
    if (guia.current) guia.current.parar();
    setEstado(''); setFalhou('');
    return Facial.coletar(cam.videoRef.current, cam.molduraRef.current, n, (m, t, info) => {
      if (!vivoRef.current) return;
      setMsg(m); setTipoMsg(''); setEstado(t === 'coletando' ? 'analisando' : ''); if (info) setProgresso(info);
    }, poses);
  };
  const finalizar = async rostos => {
    setFase('enviando'); setEstado(''); setMsg('Verificando…'); setTipoMsg('');
    await enviar(rostos);
    if (!vivoRef.current) return;
    setEstado('sucesso'); setMsg('Rosto cadastrado!'); setTipoMsg('ok');
  };

  const iniciar = async () => {
    try {
      setFase('rodada1'); setProgresso({ i: 0, n: Facial.POSES.length });
      const rostos = await coletar(Facial.POSES, Facial.POSES.length);
      if (!vivoRef.current) return;
      if (!oculos) { await finalizar(rostos); return; }
      base.current = rostos; setFase('trocar'); setEstado(''); setTipoMsg('');
      guiar();
    } catch (x) { if (vivoRef.current) { setFase('inicio'); base.current = null; voltarAoInicio(x.message); } }
  };
  const comOculos = async () => {
    try {
      setFase('rodada2'); setProgresso({ i: 0, n: Facial.POSES_OCULOS.length });
      const extra = await coletar(Facial.POSES_OCULOS, Facial.POSES_OCULOS.length);
      if (!vivoRef.current) return;
      await finalizar([...base.current, ...extra]);
    } catch (x) { if (vivoRef.current) { setFase('trocar'); voltarAoInicio(x.message); } }
  };

  const ocupado = fase === 'rodada1' || fase === 'rodada2' || fase === 'enviando';
  // Com o rosto bem posicionado, a frase diz o que fazer com os óculos (calculada na hora: muda junto com a caixa "Uso óculos")
  const frase = tipoMsg === 'ok' && fase === 'inicio' && oculos ? 'Tire os óculos e toque em Começar'
    : tipoMsg === 'ok' && fase === 'trocar' ? 'Coloque os óculos e toque em Continuar' : msg;
  return (
    <section className="tela tela-facial">
      <Cabecalho titulo={titulo} voltar={voltar} />
      <PainelCamera cam={cam} estado={estado} aoTentar={() => setTentativa(t => t + 1)} />
      <p id="status-facial" className={'instrucao status ' + tipoMsg} role="status" aria-live="polite">{frase}</p>
      <div className="area-acao">
        {ocupado
          ? <ol className="capturas" aria-label="Progresso">{Array.from({ length: progresso.n }, (_, i) => <li key={i} className={i < progresso.i ? 'feita' : i === progresso.i && fase !== 'enviando' ? 'atual' : fase === 'enviando' ? 'feita' : ''} />)}</ol>
          : <Dicas oculos={fase === 'trocar' ? 'dentro' : 'fora'} />}
        {fase === 'inicio' && (
          <label className="caixa-marcar oculos-opcao"><input type="checkbox" checked={oculos} onChange={e => setOculos(e.target.checked)} /><span>Uso óculos no dia a dia</span></label>
        )}
        {fase === 'inicio' && <button id="botao-acao" className="botao botao-primario" type="button" disabled={!pronto} onClick={iniciar}>{oculos ? 'Começar (sem óculos)' : rotuloBotao}</button>}
        {fase === 'trocar' && <button id="botao-acao" className="botao botao-primario" type="button" disabled={!pronto} onClick={comOculos}>Continuar</button>}
        {ocupado && <span className="reserva-botao" aria-hidden="true" />}
        {falhou && aoErro}
      </div>
    </section>
  );
}

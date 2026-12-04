// Peças visuais reutilizadas em todas as telas.
import { useEffect, useRef, useState } from 'react';
import { Calculo } from './lib/calculo.js';

// Ícones: o "sprite" (<symbol id="i-…">) fica no index.html
export const Icone = ({ n, className = '', ...resto }) => (
  <svg className={'icone ' + className} aria-hidden="true" {...resto}><use href={`#i-${n}`} /></svg>
);

// Campo de senha com botão de olho para MOSTRAR/OCULTAR o que está sendo digitado. Aceita as mesmas props de um <input>.
export function CampoSenha({ className = '', ...resto }) {
  const [ver, setVer] = useState(false);
  return (
    <div className="campo-senha">
      <input className={'entrada ' + className} type={ver ? 'text' : 'password'} spellCheck={false} autoCapitalize="none" autoCorrect="off" {...resto} />
      <button type="button" className="ver-senha" aria-pressed={ver} aria-label={ver ? 'Ocultar senha' : 'Mostrar senha'} title={ver ? 'Ocultar senha' : 'Mostrar senha'}
        onMouseDown={e => e.preventDefault()} onClick={() => setVer(v => !v)}><Icone n={ver ? 'olho-off' : 'olho'} /></button>
    </div>
  );
}

export const Vazio = ({ icone, titulo, texto }) => (
  <div className="vazio"><Icone n={icone} /><b>{titulo}</b><p>{texto}</p></div>
);

export const Avatar = ({ nome, tipo, trabalhando }) => (
  <span className={'avatar ' + (tipo === 'admin' ? 'admin ' : '') + (trabalhando ? 'trabalhando' : '')}>{Calculo.iniciais(nome)}</span>
);

export const Selo = ({ tipo = '', ponto, children }) => (
  <span className={'selo ' + tipo}>{ponto && <span className="ponto" />}{children}</span>
);

// Carregando (esqueleto): blocos que "respiram" no lugar do conteúdo
export const Esqueleto = ({ linhas = 3, className = '' }) => (
  <div className={'esqueleto-grupo ' + className} aria-busy="true" aria-label="Carregando">
    {Array.from({ length: linhas }, (_, i) => <span key={i} className="esqueleto" style={{ width: `${92 - (i * 17) % 40}%` }} />)}
  </div>
);
export const Carregando = () => <div className="carregando"><span className="girando" /></div>;

// <dialog> nativo: abre/fecha conforme `aberto`; clicar fora fecha. O conteúdo só existe enquanto aberto (formulários zeram sozinhos).
export function Dialogo({ aberto, aoFechar, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (aberto && !d.open) d.showModal();
    if (!aberto && d.open) d.close();
  }, [aberto]);
  return (
    <dialog ref={ref} className="dialogo" onClose={aoFechar} onMouseDown={e => { if (e.target === ref.current) aoFechar(); }}>
      {aberto ? children : null}
    </dialog>
  );
}

export const Cabecalho = ({ titulo, voltar }) => (
  <header className="cabecalho">
    <button className="botao-icone" type="button" onClick={voltar} aria-label="Voltar"><Icone n="voltar" /></button>
    <h2>{titulo}</h2>
  </header>
);

export const TituloPagina = ({ titulo, texto, children }) => (
  <header className="titulo-pagina">
    <div><h2>{titulo}</h2>{texto && <p className="suave">{texto}</p>}</div>
    {children && <div className="acoes-topo">{children}</div>}
  </header>
);

// Mostra a mensagem de erro de um carregamento e deixa tentar de novo
export const Falha = ({ erro, tentar }) => (
  <div className="cartao"><div className="vazio"><Icone n="alerta" /><b>Não foi possível carregar</b><p>{erro}</p>
    {tentar && <button className="botao botao-pequeno" type="button" onClick={tentar}>Tentar de novo</button>}</div></div>
);

export const copiarTexto = async (texto, aviso) => {
  try { await navigator.clipboard.writeText(texto); aviso('Copiado!'); }
  catch { aviso('Não foi possível copiar. Selecione o código e copie manualmente.', 'erro'); }
};

// Carga horária diária: de 1 h a 8 h (limite da jornada normal no Brasil), de 30 em 30 minutos
export const OPCOES_CARGA = Array.from({ length: 15 }, (_, i) => 60 + i * 30);
export function SeletorCarga({ valor, aoMudar, id, rotulo = 'Carga horária diária', desabilitado, className = '' }) {
  const opcoes = OPCOES_CARGA.includes(valor) ? OPCOES_CARGA : [...OPCOES_CARGA, valor].sort((a, b) => a - b);
  return (
    <select id={id} className={'entrada compacto carga-select ' + className} value={valor} aria-label={rotulo} disabled={desabilitado} onChange={e => aoMudar(+e.target.value)}>
      {opcoes.map(m => <option key={m} value={m}>{Calculo.horasCarga(m)} por dia</option>)}
    </select>
  );
}

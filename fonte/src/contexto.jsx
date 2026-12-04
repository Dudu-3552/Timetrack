// Estado global da interface: sessão (quem está logado), rotas, avisos (toasts), confirmações e relógio.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Api } from './lib/api.js';
import { Facial } from './lib/facial.js';
import { Icone, Dialogo } from './ui.jsx';

/* ------------------------------------------------------------------ sessão */
const SessaoCtx = createContext(null);
export const useSessao = () => useContext(SessaoCtx);

export function SessaoProvider({ children }) {
  const [dados, setDados] = useState(null);       // resposta de /api/eu: { usuario, empresa, local, proximo_tipo, aberto_desde }
  const [pronto, setPronto] = useState(false);
  const [empresaAlvo, setEmpresaAlvo] = useState(null);   // administrador: empresa escolhida nas telas de gestão

  const carregar = useCallback(async () => {
    try { const d = await Api.get('/eu'); setDados(d); return d; }
    catch { setDados(null); return null; }               // sem sessão (401) ou servidor fora do ar
  }, []);
  const entrar = useCallback(async () => carregar(), [carregar]);   // o servidor já gravou o cookie da sessão
  const sair = useCallback(async () => {
    try { await Api.post('/logout'); } catch { /* sem conexão: sai mesmo assim */ }
    setDados(null); setEmpresaAlvo(null);
  }, []);

  useEffect(() => {
    Api.aoExpirar = () => setDados(null);
    Api.aoPendencia = () => { carregar(); };             // senha a trocar / aceite pendente: a tela de bloqueio assume
    return () => { Api.aoExpirar = null; Api.aoPendencia = null; };
  }, [carregar]);
  useEffect(() => { carregar().finally(() => setPronto(true)); }, [carregar]);

  const valor = useMemo(() => ({ dados, usuario: dados ? dados.usuario : null, pronto, carregar, entrar, sair, empresaAlvo, setEmpresaAlvo }),
    [dados, pronto, carregar, entrar, sair, empresaAlvo]);
  return <SessaoCtx.Provider value={valor}>{children}</SessaoCtx.Provider>;
}

/* ------------------------------------------------------------------ rotas */
// publica = sem login · papeis = quem pode abrir · foco = tela cheia sem menu (fluxo de ponto)
export const TELAS = {
  login: { publica: true }, cadastro: { publica: true }, 'cadastro-rosto': { publica: true }, 'recuperar-senha': { publica: true }, privacidade: { publica: true, aberta: true },   // aberta = também para quem já está logado
  conta: { papeis: ['funcionario', 'empresa', 'admin'] },
  inicio: { papeis: ['funcionario'] }, registros: { papeis: ['funcionario'] },
  'verificacao-localizacao': { papeis: ['funcionario'], foco: true }, 'reconhecimento-facial': { papeis: ['funcionario'], foco: true },
  'ponto-registrado': { papeis: ['funcionario'], foco: true }, 'cadastrar-rosto': { papeis: ['funcionario'], foco: true },
  'empresa-painel': { papeis: ['empresa'] },
  'empresa-equipe': { papeis: ['empresa', 'admin'] }, 'empresa-pagamento': { papeis: ['empresa', 'admin'] }, 'empresa-locais': { papeis: ['empresa', 'admin'] }, relatorio: { papeis: ['empresa', 'admin'] },
  'admin-painel': { papeis: ['admin'] }, 'admin-usuarios': { papeis: ['admin'] }, 'admin-registros': { papeis: ['admin', 'empresa'] }
};
export const TELA_INICIAL = { funcionario: 'inicio', empresa: 'empresa-painel', admin: 'admin-painel' };

const RotaCtx = createContext(null);
export const useRota = () => useContext(RotaCtx);

const lerHash = () => decodeURIComponent((location.hash || '').replace(/^#\/?/, '')) || 'login';

export function RotaProvider({ children }) {
  const [rota, setRota] = useState({ nome: lerHash(), params: {}, chave: 0 });
  const ir = useCallback((nome, params = {}, { trocar = false } = {}) => {
    Facial.parar();                                         // trocar de tela sempre desliga a câmera
    setRota(r => ({ nome, params, chave: r.chave + 1 }));
    const h = '#/' + nome;
    if (location.hash !== h) (trocar ? history.replaceState : history.pushState).call(history, null, '', h);
    window.scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const voltar = () => { Facial.parar(); setRota(r => ({ nome: lerHash(), params: {}, chave: r.chave + 1 })); };
    window.addEventListener('popstate', voltar);
    return () => window.removeEventListener('popstate', voltar);
  }, []);
  const valor = useMemo(() => ({ ...rota, ir }), [rota, ir]);
  return <RotaCtx.Provider value={valor}>{children}</RotaCtx.Provider>;
}

/* ------------------------------------------------------------------ avisos e confirmações */
const AvisoCtx = createContext(null);
export const useAviso = () => useContext(AvisoCtx).aviso;
export const useConfirmar = () => useContext(AvisoCtx).confirmar;

export function AvisosProvider({ children }) {
  const [lista, setLista] = useState([]);
  const [pergunta, setPergunta] = useState(null);
  const contador = useRef(0);

  const aviso = useCallback((texto, tipo = 'ok') => {
    const id = ++contador.current;
    setLista(l => [...l, { id, texto, tipo }]);
    setTimeout(() => setLista(l => l.filter(x => x.id !== id)), tipo === 'erro' ? 5500 : 3200);
  }, []);
  const confirmar = useCallback((titulo, texto, rotulo = 'Confirmar') =>
    new Promise(resolver => setPergunta({ titulo, texto, rotulo, resolver })), []);
  const responder = sim => { pergunta.resolver(sim); setPergunta(null); };

  const valor = useMemo(() => ({ aviso, confirmar }), [aviso, confirmar]);
  return (
    <AvisoCtx.Provider value={valor}>
      {children}
      <div className="avisos" aria-live="polite">
        {lista.map(a => (
          <div key={a.id} className={'aviso-toast ' + a.tipo} role={a.tipo === 'erro' ? 'alert' : 'status'}>
            <Icone n={a.tipo === 'erro' ? 'alerta' : 'ok'} /><span>{a.texto}</span>
          </div>
        ))}
      </div>
      <Dialogo aberto={!!pergunta} aoFechar={() => pergunta && responder(false)}>
        {pergunta && (
          <div className="formulario">
            <div><h3>{pergunta.titulo}</h3><p className="suave">{pergunta.texto}</p></div>
            <div className="dialogo-acoes">
              <button type="button" className="botao" onClick={() => responder(false)}>Cancelar</button>
              <button type="button" className="botao botao-primario" autoFocus onClick={() => responder(true)}>{pergunta.rotulo}</button>
            </div>
          </div>
        )}
      </Dialogo>
    </AvisoCtx.Provider>
  );
}

/* ------------------------------------------------------------------ tema (escuro / claro) */
// O tema fica em <html data-tema> (um script no index.html já aplica o salvo antes de desenhar a página: sem "piscada").
const TemaCtx = createContext(null);
export const useTema = () => useContext(TemaCtx);

export function TemaProvider({ children }) {
  const [tema, setTema] = useState(() => (document.documentElement.dataset.tema === 'claro' ? 'claro' : 'escuro'));
  useEffect(() => {
    document.documentElement.dataset.tema = tema;
    try { localStorage.setItem('tt_tema', tema); } catch { /* modo privativo: só não lembra */ }
    const m = document.querySelector('meta[name=theme-color]');
    if (m) m.setAttribute('content', tema === 'claro' ? '#f1f5f2' : '#080d0b');
  }, [tema]);
  const alternar = useCallback(() => setTema(t => (t === 'escuro' ? 'claro' : 'escuro')), []);
  const valor = useMemo(() => ({ tema, alternar }), [tema, alternar]);
  return <TemaCtx.Provider value={valor}>{children}</TemaCtx.Provider>;
}

export function BotaoTema() {
  const { tema, alternar } = useTema();
  const rotulo = tema === 'escuro' ? 'Mudar para o tema claro' : 'Mudar para o tema escuro';
  return (
    <button type="button" className="alternar-tema" onClick={alternar} aria-label={rotulo} title={rotulo}>
      <Icone n={tema === 'escuro' ? 'sol' : 'lua'} />
    </button>
  );
}

/* ------------------------------------------------------------------ tempo real (servidor → telas) */
// Uma única conexão EventSource por sessão. Quando o servidor avisa que algo mudou (ponto batido, equipe alterada…), as telas
// que pediram (useDados com aoVivo) buscam os dados de novo na hora. Se a conexão cair, o navegador reconecta sozinho e atualiza.
const EventosCtx = createContext({ ligado: false, assinar: () => () => {} });
export const useAoVivo = () => useContext(EventosCtx);

export function EventosProvider({ children }) {
  const { usuario } = useSessao();
  const [ligado, setLigado] = useState(false);
  const assinantes = useRef(new Set()), espera = useRef(0);
  const avisar = useCallback(() => {                      // junta rajadas de eventos numa só atualização
    clearTimeout(espera.current);
    espera.current = setTimeout(() => assinantes.current.forEach(f => f()), 250);
  }, []);
  const uid = usuario ? usuario.id : null;
  useEffect(() => {
    if (!uid || typeof EventSource === 'undefined') return;
    let primeira = true;
    const es = new EventSource('/api/eventos');              // cookie de sessão vai junto sozinho (nada de token na URL)
    es.addEventListener('pronto', () => { setLigado(true); if (!primeira) avisar(); primeira = false; });   // reconectou: atualiza
    es.addEventListener('mudanca', avisar);
    es.onerror = () => setLigado(false);
    return () => { es.close(); setLigado(false); clearTimeout(espera.current); };
  }, [uid, avisar]);
  const assinar = useCallback(fn => { assinantes.current.add(fn); return () => assinantes.current.delete(fn); }, []);
  const valor = useMemo(() => ({ ligado, assinar }), [ligado, assinar]);
  return <EventosCtx.Provider value={valor}>{children}</EventosCtx.Provider>;
}

/* ------------------------------------------------------------------ relógio */
// Devolve Date.now() atualizado a cada `ms` (alinhado ao início do segundo): faz relógios e cronômetros "correrem" sozinhos.
export function useAgora(ms = 1000) {
  const [agora, setAgora] = useState(Date.now());
  useEffect(() => {
    let t;
    const ciclo = () => { setAgora(Date.now()); t = setTimeout(ciclo, ms - (Date.now() % ms) + 5); };
    ciclo();
    return () => clearTimeout(t);
  }, [ms]);
  return agora;
}

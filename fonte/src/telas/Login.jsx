import { useEffect, useRef, useState } from 'react';
import { Api, dormir } from '../lib/api.js';
import { Facial } from '../lib/facial.js';
import { useSessao, useRota } from '../contexto.jsx';
import { Icone, CampoSenha } from '../ui.jsx';
import { useCamera, PainelCamera } from '../camera.jsx';

export default function Login() {
  const { entrar } = useSessao(), { ir } = useRota();
  const [email, setEmail] = useState(''), [senha, setSenha] = useState('');
  const [erro, setErro] = useState(''), [enviando, setEnviando] = useState(false);
  const [facial, setFacial] = useState(false), [tentativa, setTentativa] = useState(0);
  const [msg, setMsg] = useState(''), [tipoMsg, setTipoMsg] = useState(''), [estado, setEstado] = useState('');
  const [loginFacial, setLoginFacial] = useState(false);       // o servidor diz se entrar só com o rosto está liberado
  const cam = useCamera();
  useEffect(() => { Api.get('/publico').then(d => setLoginFacial(!!d.login_facial)).catch(() => {}); }, []);

  const enviar = async e => {
    e.preventDefault(); setEnviando(true); setErro('');
    try {
      await Api.post('/login', { email: email.trim().toLowerCase(), senha });
      const d = await entrar();
      if (!d) throw new Error('Não foi possível carregar a sua conta. Tente de novo.');
    } catch (x) { setErro(x.message); setEnviando(false); }
  };

  // Login pelo rosto: liga a câmera → moldura + virar a cabeça para os lados → servidor compara
  useEffect(() => {
    if (!facial) return;
    let vivo = true;
    (async () => {
      setEstado(''); setMsg(''); setTipoMsg('');
      if (!(await cam.ligar()) || !vivo) return;
      try {
        setMsg('Carregando reconhecimento…');
        await Facial.carregar();
        if (!vivo) return;
        const descritor = await Facial.capturarComGiro(cam.videoRef.current, cam.molduraRef.current, (m, etapa) => {
          setMsg(m); setEstado(etapa === 'confirmando' ? 'analisando' : '');
        });
        if (!vivo || !descritor) return;
        setEstado(''); setMsg('Verificando…');
        await Api.post('/login-facial', { descritor });
        setEstado('sucesso'); setMsg('Rosto reconhecido!'); setTipoMsg('ok');
        await dormir(600);
        if (vivo) await entrar();
      } catch (e) {
        if (!vivo) return;
        Facial.parar(); setEstado('falha'); setMsg(e.message); setTipoMsg('falha');
      }
    })();
    return () => { vivo = false; Facial.parar(); };
  }, [facial, tentativa]); // eslint-disable-line

  const alternarFacial = () => { setErro(''); setFacial(f => !f); setTentativa(0); };
  const falhou = estado === 'falha';

  return (
    <section className="tela tela-login tela-publica">
      <header className="identidade so-mobile">
        <img className="logo" src="imagens/logo.svg" alt="" />
        <h1 className="titulo-marca">Time<span>Track</span></h1>
        <p className="subtitulo">Controle • Gestão • Confiança</p>
      </header>

      <div className="titulo-tela">
        <h2>Entrar</h2>
        <p className="suave">{loginFacial ? 'Acesse com e-mail e senha. Funcionários também podem entrar com o rosto.' : 'Acesse com o seu e-mail e senha.'}</p>
      </div>

      <form id="formulario-login" className="formulario" onSubmit={enviar}>
        <div className="campo"><label className="rotulo" htmlFor="login-email">E-mail</label>
          <input id="login-email" className="entrada" type="email" autoComplete="email" placeholder="seu@email.com" required value={email} onChange={e => setEmail(e.target.value)} /></div>
        <div className="campo"><div className="linha-rotulo"><label className="rotulo" htmlFor="login-senha">Senha</label>
          <button id="link-esqueci-senha" className="link link-discreto" type="button" onClick={() => ir('recuperar-senha')}>Esqueci minha senha</button></div>
          <CampoSenha id="login-senha" autoComplete="current-password" placeholder="••••••••" required value={senha} onChange={e => setSenha(e.target.value)} /></div>
        <p id="mensagem-erro" className="erro" role="alert">{erro}</p>
        <button id="botao-entrar" className="botao botao-primario" type="submit" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
      </form>

      {loginFacial && <div className="separador">ou</div>}

      {loginFacial && (
        <button id="botao-login-facial" className="botao" type="button" onClick={alternarFacial}>
          <Icone n="rosto" /><span>{facial ? 'Cancelar reconhecimento' : 'Entrar com reconhecimento facial'}</span>
        </button>
      )}

      {loginFacial && facial && (
        <div id="painel-facial">
          <PainelCamera cam={cam} estado={estado} aoTentar={() => setTentativa(t => t + 1)}>
            <p id="status-facial" className={'status ' + tipoMsg} role="status" aria-live="polite">{msg}</p>
            {falhou && <button type="button" className="botao botao-pequeno" onClick={() => setTentativa(t => t + 1)}>Tentar novamente</button>}
          </PainelCamera>
        </div>
      )}

      <div className="rodape-publico">
        <p className="suave">Ainda não tem conta? <button className="link" type="button" onClick={() => ir('cadastro')}>Cadastre-se</button></p>
        <a className="link link-discreto" href="#/privacidade">Política de Privacidade e Termos de Uso</a>
      </div>
    </section>
  );
}

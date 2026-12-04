import { useEffect, useRef, useState } from 'react';
import { Api } from '../lib/api.js';
import { useRota } from '../contexto.jsx';
import { Icone, CampoSenha } from '../ui.jsx';

const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// "Esqueci minha senha": 1) digita o e-mail → recebe um código de 6 dígitos; 2) digita o código e a senha nova.
// A resposta do servidor é a mesma exista a conta ou não: a tela nunca confirma se um e-mail está cadastrado.
export default function RecuperarSenha() {
  const { ir } = useRota();
  const [etapa, setEtapa] = useState('email');            // email | codigo | pronto
  const [email, setEmail] = useState('');
  const [codigo, setCodigo] = useState(''), [nova, setNova] = useState(''), [conf, setConf] = useState('');
  const [erro, setErro] = useState(''), [info, setInfo] = useState(''), [ocupado, setOcupado] = useState(false);
  const [teste, setTeste] = useState(false), [validade, setValidade] = useState(10), [espera, setEspera] = useState(0);
  const campoCodigo = useRef(null);
  const emailLimpo = email.trim().toLowerCase();

  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera(e => e - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  const pedirCodigo = async e => {
    e && e.preventDefault();
    if (!EMAIL_OK.test(emailLimpo)) { setErro('Digite um e-mail válido.'); return; }
    setOcupado(true); setErro(''); setInfo('');
    try {
      const r = await Api.post('/senha/codigo', { email: emailLimpo });
      setTeste(!!r.modo_teste); setValidade(r.validade_min || 10); setEspera(r.reenvio_s || 60); setCodigo('');
      setEtapa('codigo'); setTimeout(() => campoCodigo.current && campoCodigo.current.focus(), 50);
    } catch (x) { setErro(x.message); }
    setOcupado(false);
  };

  const redefinir = async e => {
    e.preventDefault(); setErro('');
    if (nova !== conf) { setErro('A confirmação não é igual à senha nova.'); return; }
    setOcupado(true);
    try { await Api.post('/senha/redefinir', { email: emailLimpo, codigo, nova }); setEtapa('pronto'); }
    catch (x) { setErro(x.message); setCodigo(''); }
    setOcupado(false);
  };

  return (
    <section className="tela tela-login tela-publica">
      <header className="identidade so-mobile">
        <img className="logo" src="imagens/logo.svg" alt="" />
        <h1 className="titulo-marca">Time<span>Track</span></h1>
      </header>

      {etapa === 'pronto' ? (
        <>
          <div className="titulo-tela">
            <h2>Senha redefinida</h2>
            <p className="suave">Pronto! Agora você já pode entrar com a senha nova. Por segurança, as outras sessões abertas da sua conta foram encerradas.</p>
          </div>
          <button id="botao-ir-login" className="botao botao-primario" type="button" onClick={() => ir('login')}>Entrar</button>
        </>
      ) : (
        <>
          <div className="titulo-tela">
            <h2>Esqueci minha senha</h2>
            <p className="suave">{etapa === 'email' ? 'Digite o e-mail da sua conta. Enviaremos um código de 6 dígitos para você criar uma senha nova.'
              : <>Se existir uma conta com <b>{emailLimpo}</b>, enviamos um código de 6 dígitos. Ele vale por {validade} minutos. Olhe também a caixa de spam.</>}</p>
          </div>

          {etapa === 'email' && (
            <form id="formulario-recuperar" className="formulario" onSubmit={pedirCodigo}>
              <div className="campo"><label className="rotulo" htmlFor="rec-email">E-mail</label>
                <input id="rec-email" className="entrada" type="email" autoComplete="email" placeholder="seu@email.com" required autoFocus value={email} onChange={e => setEmail(e.target.value)} /></div>
              {erro && <p className="erro" role="alert">{erro}</p>}
              <button id="botao-enviar-recuperacao" className="botao botao-primario" type="submit" disabled={ocupado}>{ocupado ? 'Enviando…' : 'Enviar código'}</button>
            </form>
          )}

          {etapa === 'codigo' && (
            <form id="formulario-redefinir" className="formulario" onSubmit={redefinir}>
              {teste && <p className="aviso-teste">Modo de teste: o envio de e-mail ainda não foi configurado no servidor. O código aparece no terminal onde o <b>servidor.py</b> está rodando.</p>}
              <div className="campo"><label className="rotulo" htmlFor="rec-codigo">Código de 6 dígitos</label>
                <input id="rec-codigo" ref={campoCodigo} className="entrada entrada-codigo" inputMode="numeric" autoComplete="one-time-code" maxLength={8} placeholder="000000" required
                  value={codigo} onChange={e => { setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6)); setErro(''); }} /></div>
              <div className="campo"><label className="rotulo" htmlFor="rec-nova">Senha nova</label>
                <CampoSenha id="rec-nova" autoComplete="new-password" minLength={8} required value={nova} onChange={e => setNova(e.target.value)} />
                <span className="ajuda">Mínimo de 8 caracteres. Evite sequências e senhas óbvias.</span></div>
              <div className="campo"><label className="rotulo" htmlFor="rec-conf">Repita a senha nova</label>
                <CampoSenha id="rec-conf" autoComplete="new-password" minLength={8} required value={conf} onChange={e => setConf(e.target.value)} /></div>
              {erro && <p className="erro" role="alert">{erro}</p>}
              <button id="botao-redefinir" className="botao botao-primario" type="submit" disabled={ocupado || codigo.length !== 6}>{ocupado ? 'Salvando…' : 'Redefinir senha'}</button>
              <p className="ajuda centro">Não chegou? {espera > 0
                ? `Você pode pedir outro código em ${espera} s.`
                : <button id="botao-reenviar-recuperacao" className="link link-discreto" type="button" onClick={pedirCodigo} disabled={ocupado}>Enviar outro código</button>}
                {' '}<button className="link link-discreto" type="button" onClick={() => { setEtapa('email'); setErro(''); }}>Trocar e-mail</button></p>
            </form>
          )}

          <p className="rodape-publico"><button className="link link-discreto" type="button" onClick={() => ir('login')}><Icone n="voltar" /> Voltar ao login</button></p>
        </>
      )}
    </section>
  );
}

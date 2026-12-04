import { useEffect, useRef, useState } from 'react';
import { Api } from '../lib/api.js';
import { Icone } from '../ui.jsx';

const EMAIL_OK = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const DIGITOS = 6;
// Respostas do servidor em que o código atual não adianta mais: só pedindo outro
const CODIGO_INUTIL = ['TENTATIVAS', 'EXPIRADO', 'USADO', 'SEM_CODIGO'];

// Campo de e-mail com verificação: "Enviar código" → a pessoa digita os 6 números recebidos → "E-mail verificado".
// `aoVerificar(prova)` entrega ao formulário a prova que o servidor exige para criar a conta (ou null quando a verificação se perde).
export default function VerificacaoEmail({ email, aoMudarEmail, aoVerificar, desabilitado }) {
  const [fase, setFase] = useState('inicio');          // inicio | enviando | enviado | verificando | verificado
  const [enviadoPara, setEnviadoPara] = useState('');
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState(''), [info, setInfo] = useState('');
  const [teste, setTeste] = useState(false), [inutil, setInutil] = useState(false);
  const [espera, setEspera] = useState(0), [validade, setValidade] = useState(10);
  const campoCodigo = useRef(null);
  const emailLimpo = email.trim().toLowerCase();
  const valido = EMAIL_OK.test(emailLimpo);
  const focarCodigo = () => setTimeout(() => campoCodigo.current && campoCodigo.current.focus(), 50);

  // contagem regressiva do "Reenviar código"
  useEffect(() => {
    if (espera <= 0) return;
    const t = setTimeout(() => setEspera(e => e - 1), 1000);
    return () => clearTimeout(t);
  }, [espera]);

  const reiniciar = () => {
    setFase('inicio'); setCodigo(''); setErro(''); setInfo(''); setTeste(false); setInutil(false); setEspera(0); setEnviadoPara('');
    aoVerificar(null);
  };

  const mudarEmail = e => {
    const v = e.target.value;
    aoMudarEmail(v);
    if (fase !== 'inicio' && v.trim().toLowerCase() !== enviadoPara) reiniciar();   // outro e-mail: precisa de outro código
  };

  const enviarCodigo = async () => {
    if (!valido || fase === 'enviando') return;
    const voltar = fase;
    setFase('enviando'); setErro(''); setInfo('');
    try {
      const r = await Api.post('/cadastro/codigo', { email: emailLimpo });
      setEnviadoPara(emailLimpo); setCodigo(''); setInutil(false); setTeste(!!r.modo_teste);
      setEspera(r.reenvio_s || 60); setValidade(r.validade_min || 10); setFase('enviado'); focarCodigo();
    } catch (x) {
      if (x.dados && x.dados.espera) {
        // pediu de novo cedo demais: o código anterior ainda vale, então só mostra a espera
        setEnviadoPara(emailLimpo); setEspera(x.dados.espera); setFase('enviado');
        setInfo('Um código foi enviado há pouco. Digite-o abaixo ou aguarde para pedir outro.'); focarCodigo();
      } else {
        setFase(voltar === 'verificando' || voltar === 'verificado' ? 'enviado' : voltar); setErro(x.message);
      }
    }
  };

  const verificar = async valor => {
    setFase('verificando'); setErro(''); setInfo('');
    try {
      const { prova } = await Api.post('/cadastro/verificar', { email: enviadoPara, codigo: valor });
      setFase('verificado'); aoVerificar(prova);
    } catch (x) {
      setFase('enviado'); setErro(x.message); setCodigo('');
      if (x.dados && CODIGO_INUTIL.includes(x.dados.codigo)) setInutil(true); else focarCodigo();
    }
  };

  const digitar = e => {
    const v = e.target.value.replace(/\D/g, '').slice(0, DIGITOS);      // aceita colar "123 456"
    setCodigo(v); setErro('');
    if (v.length === DIGITOS) verificar(v);
  };

  const verificado = fase === 'verificado';
  const esperando = fase === 'enviado' && espera > 0;
  const rotuloBotao = fase === 'enviando' ? 'Enviando…' : fase === 'inicio' ? 'Enviar código' : esperando ? `Reenviar em ${espera}s` : 'Reenviar código';

  return (
    <div className="campo bloco-email">
      <label className="rotulo" htmlFor="cad-email">E-mail</label>
      <div className="linha-campo">
        <input id="cad-email" className="entrada" type="email" autoComplete="email" placeholder="seu@email.com" required
          readOnly={verificado} disabled={desabilitado} value={email} onChange={mudarEmail} />
        {verificado
          ? <button type="button" className="botao botao-pequeno" onClick={reiniciar} disabled={desabilitado}>Trocar</button>
          : <button type="button" id="botao-enviar-codigo" className="botao botao-pequeno" onClick={enviarCodigo}
              disabled={desabilitado || !valido || fase === 'enviando' || fase === 'verificando' || esperando}>{rotuloBotao}</button>}
      </div>

      {verificado && <p className="email-verificado" role="status"><Icone n="ok" /> E-mail verificado</p>}

      {(fase === 'enviado' || fase === 'verificando') && (
        <div className="verificacao-codigo">
          <label className="rotulo" htmlFor="cad-codigo-email">Código de {DIGITOS} dígitos</label>
          <input id="cad-codigo-email" ref={campoCodigo} className="entrada entrada-codigo" inputMode="numeric" autoComplete="one-time-code"
            maxLength={DIGITOS + 2} placeholder="000000" aria-describedby="ajuda-codigo-email"
            disabled={desabilitado || fase === 'verificando' || inutil} value={codigo} onChange={digitar} />
          <span id="ajuda-codigo-email" className="ajuda">
            {fase === 'verificando' ? 'Conferindo o código…'
              : inutil ? 'Peça um novo código para continuar.'
              : <>Enviamos um código para <b>{enviadoPara}</b>. Ele vale por {validade} minutos. Se não achar, olhe a caixa de spam.</>}
          </span>
          {info && <span className="ajuda">{info}</span>}
          {teste && <p className="aviso-teste">Modo de teste: o envio de e-mail ainda não foi configurado no servidor. O código aparece no terminal onde o <b>servidor.py</b> está rodando.</p>}
        </div>
      )}

      {erro && <p className="erro" role="alert">{erro}</p>}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Api, dormir } from '../lib/api.js';
import { Rascunho } from '../lib/rascunho.js';
import { useSessao, useRota } from '../contexto.jsx';
import { Icone, CampoSenha } from '../ui.jsx';
import VerificacaoEmail from './VerificacaoEmail.jsx';

// Criar conta: SÓ os dados. O rosto do funcionário é cadastrado na tela seguinte (cadastro-rosto), separada,
// para a câmera não dividir a tela com o formulário (teclado do celular + câmera faziam a página tremer).
export default function Cadastro({ params }) {
  const { entrar } = useSessao(), { ir } = useRota();
  const volta = params && params.voltando ? Rascunho.ler() : null;      // voltou da tela do rosto para corrigir algum dado
  const [perfil, setPerfil] = useState(volta ? volta.perfil : null);       // null (escolhendo) | 'empresa' | 'funcionario'
  const [f, setF] = useState(volta ? volta.f : { nome: '', email: '', senha: '', codigo: '' });
  const [erro, setErro] = useState(''), [enviando, setEnviando] = useState(false);
  const [aceite, setAceite] = useState(volta ? volta.aceite : false), [aceiteBio, setAceiteBio] = useState(volta ? volta.aceiteBio : false);   // LGPD: aceite da política e consentimento específico
  const [prova, setProva] = useState(null), [reinicioEmail, setReinicioEmail] = useState(0);   // prova de que o e-mail foi confirmado pelo código de 6 dígitos
  const [exigeEmail, setExigeEmail] = useState(false);          // o servidor só exige o código quando VERIFICAR_EMAIL_CADASTRO=sim
  const enviandoRef = useRef(false);
  const mudar = campo => e => setF(x => ({ ...x, [campo]: e.target.value }));
  const empresa = perfil === 'empresa';

  useEffect(() => { if (!volta) Rascunho.limpar(); }, []); // eslint-disable-line
  useEffect(() => { Api.get('/publico').then(d => setExigeEmail(!!d.verificar_email)).catch(() => {}); }, []);

  const enviar = async e => {
    e.preventDefault();
    if (enviandoRef.current) return;
    if (exigeEmail && !prova) { setErro('Confirme o e-mail com o código de 6 dígitos.'); return; }
    if (!aceite || (perfil === 'funcionario' && !aceiteBio)) { setErro('Marque as autorizações abaixo.'); return; }
    const corpo = { tipo: perfil, nome: f.nome.trim(), email: f.email.trim().toLowerCase(), senha: f.senha, aceite: true };
    if (exigeEmail) corpo.prova_email = prova;
    if (perfil === 'funcionario') {
      corpo.aceite_biometrico = true;
      corpo.codigo_empresa = f.codigo.trim();
      Rascunho.salvar({ perfil, f, aceite, aceiteBio, corpo });       // segue para a tela do rosto
      ir('cadastro-rosto');
      return;
    }
    enviandoRef.current = true; setEnviando(true); setErro('');
    try {
      await Api.post('/cadastro', corpo);
      await dormir(300);
      await entrar();
    } catch (x) {
      setErro(x.message);
      if (x.dados && x.dados.codigo === 'EMAIL_NAO_VERIFICADO') { setExigeEmail(true); setProva(null); setReinicioEmail(n => n + 1); }   // a verificação venceu: pede o código de novo
      setEnviando(false);
    } finally { enviandoRef.current = false; }
  };

  return (
    <section className="tela tela-cadastro">
      <header className="cabecalho">
        <button className="botao-icone" type="button" onClick={() => { Rascunho.limpar(); ir('login'); }} aria-label="Voltar"><Icone n="voltar" /></button>
        <h2>Criar conta</h2>
      </header>

      {!perfil && (
        <div id="passo-perfil" className="pilha">
          <div className="titulo-tela">
            <h2>Como você vai usar o TimeTrack?</h2>
            <p className="suave">Escolha o tipo de conta.</p>
          </div>
          <div className="escolha-perfil">
            <button type="button" className="perfil" data-perfil="empresa" onClick={() => setPerfil('empresa')}>
              <span className="acao-icone"><Icone n="predio" /></span><b>Sou uma empresa</b>
              <span className="suave">Locais, equipe e relatórios.</span>
            </button>
            <button type="button" className="perfil" data-perfil="funcionario" onClick={() => setPerfil('funcionario')}>
              <span className="acao-icone"><Icone n="rosto" /></span><b>Sou funcionário</b>
              <span className="suave">Ponto com rosto e localização.</span>
            </button>
          </div>
        </div>
      )}

      {perfil && (
        <form id="passo-dados" className="formulario" onSubmit={enviar}>
          <div className="perfil-escolhido"><b>{empresa ? 'Conta de empresa' : 'Conta de funcionário'}</b>
            <button type="button" className="link" onClick={() => { setPerfil(null); setErro(''); setEnviando(false); setProva(null); }}>Trocar</button></div>

          <div className="campo"><label className="rotulo" htmlFor="cad-nome">{empresa ? 'Nome da empresa' : 'Nome completo'}</label>
            <input id="cad-nome" className="entrada" autoComplete="name" required value={f.nome} onChange={mudar('nome')} /></div>
          {exigeEmail
            ? <VerificacaoEmail key={reinicioEmail} email={f.email} desabilitado={enviando}
                aoMudarEmail={v => setF(x => ({ ...x, email: v }))} aoVerificar={setProva} />
            : <div className="campo"><label className="rotulo" htmlFor="cad-email">E-mail</label>
                <input id="cad-email" className="entrada" type="email" autoComplete="email" required value={f.email} onChange={mudar('email')} /></div>}
          <div className="campo"><label className="rotulo" htmlFor="cad-senha">Senha</label>
            <CampoSenha id="cad-senha" minLength={8} autoComplete="new-password" placeholder="Mínimo de 8 caracteres" required value={f.senha} onChange={mudar('senha')} /></div>
          {!empresa && (
            <div className="campo"><label className="rotulo" htmlFor="cad-codigo">Código da empresa</label>
              <input id="cad-codigo" className="entrada" autoComplete="off" autoCapitalize="characters" maxLength={10} placeholder="Ex.: K7M2QX" required value={f.codigo} onChange={mudar('codigo')} />
              <span className="ajuda">Peça o código à sua empresa.</span></div>
          )}
          <label className="caixa-marcar"><input id="cad-aceite" type="checkbox" checked={aceite} onChange={e => setAceite(e.target.checked)} disabled={enviando} />
            <span>Li e aceito a <a className="link" href="#/privacidade" target="_blank" rel="noopener noreferrer">Política de Privacidade e os Termos de Uso</a>.</span></label>
          {!empresa && (
            <label className="caixa-marcar"><input id="cad-aceite-bio" type="checkbox" checked={aceiteBio} onChange={e => setAceiteBio(e.target.checked)} disabled={enviando} />
              <span>Autorizo o uso do meu <b>rosto</b> (dado biométrico) e da minha <b>localização no momento do ponto</b>. Posso apagar o rosto em “Conta”.</span></label>
          )}
          <p id="mensagem-erro" className="erro" role="alert">{erro}</p>
          <button id="botao-criar" className="botao botao-primario" type="submit" disabled={enviando || (exigeEmail && !prova) || !aceite || (!empresa && !aceiteBio)}>
            {empresa ? 'Criar conta da empresa' : 'Continuar: cadastrar rosto'}
          </button>
          {!empresa && <p className="ajuda centro">Próximo passo: cadastro do rosto.</p>}
        </form>
      )}
    </section>
  );
}

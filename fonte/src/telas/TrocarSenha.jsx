import { useState } from 'react';
import { Api } from '../lib/api.js';
import { useSessao, useRota } from '../contexto.jsx';
import { CampoSenha } from '../ui.jsx';

// Formulário de troca de senha (usado na tela de bloqueio e em "Conta")
export function FormSenha({ aoConcluir, rotulo = 'Salvar nova senha' }) {
  const [f, setF] = useState({ atual: '', nova: '', conf: '' });
  const [erro, setErro] = useState(''), [enviando, setEnviando] = useState(false);
  const mudar = campo => e => setF(x => ({ ...x, [campo]: e.target.value }));
  const enviar = async e => {
    e.preventDefault(); setErro('');
    if (f.nova !== f.conf) { setErro('A confirmação não é igual à senha nova.'); return; }
    setEnviando(true);
    try { await Api.post('/senha', { atual: f.atual, nova: f.nova }); setF({ atual: '', nova: '', conf: '' }); aoConcluir && await aoConcluir(); }
    catch (x) { setErro(x.message); }
    setEnviando(false);
  };
  return (
    <form className="formulario" onSubmit={enviar}>
      <div className="campo"><label className="rotulo" htmlFor="senha-atual">Senha atual</label>
        <CampoSenha id="senha-atual" autoComplete="current-password" required value={f.atual} onChange={mudar('atual')} /></div>
      <div className="campo"><label className="rotulo" htmlFor="senha-nova">Senha nova</label>
        <CampoSenha id="senha-nova" autoComplete="new-password" minLength={8} required value={f.nova} onChange={mudar('nova')} />
        <span className="ajuda">Mínimo de 8 caracteres. Evite sequências e senhas óbvias.</span></div>
      <div className="campo"><label className="rotulo" htmlFor="senha-conf">Repita a senha nova</label>
        <CampoSenha id="senha-conf" autoComplete="new-password" minLength={8} required value={f.conf} onChange={mudar('conf')} /></div>
      {erro && <p className="erro" role="alert">{erro}</p>}
      <button id="botao-salvar-senha" className="botao botao-primario" type="submit" disabled={enviando}>{enviando ? 'Salvando…' : rotulo}</button>
    </form>
  );
}

// Tela de bloqueio: o servidor exige uma senha nova antes de liberar o resto do sistema
export default function TrocarSenhaObrigatoria() {
  const { entrar, sair } = useSessao(), { ir } = useRota();
  return (
    <section className="tela">
      <div className="titulo-tela">
        <h2>Crie uma senha nova</h2>
        <p className="suave">Por segurança, a senha que você recebeu (ou a senha inicial do sistema) precisa ser trocada antes de continuar.</p>
      </div>
      <FormSenha rotulo="Trocar senha e continuar" aoConcluir={entrar} />
      <p className="centro"><button className="link" type="button" onClick={async () => { await sair(); ir('login'); }}>Sair</button></p>
    </section>
  );
}

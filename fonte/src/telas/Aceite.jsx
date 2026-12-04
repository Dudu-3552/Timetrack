import { useState } from 'react';
import { Api } from '../lib/api.js';
import { useSessao, useRota } from '../contexto.jsx';

// Tela de bloqueio (LGPD): quem já tinha conta precisa aceitar a Política de Privacidade vigente antes de continuar
export default function AceiteObrigatorio() {
  const { usuario, entrar, sair } = useSessao(), { ir } = useRota();
  const [aceite, setAceite] = useState(false), [bio, setBio] = useState(false);
  const [erro, setErro] = useState(''), [enviando, setEnviando] = useState(false);
  const func = usuario.tipo === 'funcionario';
  const enviar = async e => {
    e.preventDefault(); setEnviando(true); setErro('');
    try { await Api.post('/conta/aceite', { aceite: true, aceite_biometrico: func ? true : undefined }); await entrar(); }
    catch (x) { setErro(x.message); setEnviando(false); }
  };
  return (
    <section className="tela">
      <div className="titulo-tela">
        <h2>Antes de continuar</h2>
        <p className="suave">Atualizamos a Política de Privacidade e os Termos de Uso do TimeTrack. Leia e confirme para seguir usando.</p>
      </div>
      <form className="formulario" onSubmit={enviar}>
        <label className="caixa-marcar"><input id="aceite-politica" type="checkbox" checked={aceite} onChange={e => setAceite(e.target.checked)} />
          <span>Li e aceito a <a className="link" href="#/privacidade" target="_blank" rel="noopener noreferrer">Política de Privacidade e os Termos de Uso</a>.</span></label>
        {func && (
          <label className="caixa-marcar"><input id="aceite-biometria" type="checkbox" checked={bio} onChange={e => setBio(e.target.checked)} />
            <span>Autorizo o uso do meu <b>rosto</b> (dado biométrico) e da minha <b>localização no momento do ponto</b> para controlar a minha jornada de trabalho. Posso apagar o meu rosto quando quiser em “Conta”.</span></label>
        )}
        {erro && <p className="erro" role="alert">{erro}</p>}
        <button id="botao-aceitar" className="botao botao-primario" type="submit" disabled={enviando || !aceite || (func && !bio)}>Aceitar e continuar</button>
      </form>
      <p className="centro"><button className="link" type="button" onClick={async () => { await sair(); ir('login'); }}>Não aceito — sair</button></p>
    </section>
  );
}

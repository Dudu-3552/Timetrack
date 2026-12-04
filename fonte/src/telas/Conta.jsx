import { useState } from 'react';
import { Api } from '../lib/api.js';
import { useSessao, useRota, useAviso } from '../contexto.jsx';
import { Icone, TituloPagina, Dialogo, CampoSenha } from '../ui.jsx';
import { FormSenha } from './TrocarSenha.jsx';

const PAPEIS = { admin: 'Administrador', empresa: 'Empresa', funcionario: 'Funcionário' };

// "Conta": dados da pessoa, troca de senha e direitos da LGPD (baixar dados, apagar o rosto, excluir a conta)
export default function Conta() {
  const { usuario, dados, carregar, sair } = useSessao(), { ir } = useRota(), aviso = useAviso();
  const [dialogo, setDialogo] = useState(null);               // null | 'rosto' | 'excluir'
  const [senha, setSenha] = useState(''), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false);
  const func = usuario.tipo === 'funcionario';

  const baixar = async () => {
    try {
      const d = await Api.get('/conta/dados');
      const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: 'meus-dados-timetrack.json' });
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (x) { aviso(x.message, 'erro'); }
  };
  const fechar = () => { setDialogo(null); setSenha(''); setErro(''); setOcupado(false); };
  const apagarRosto = async () => {
    setOcupado(true);
    try { await Api.del('/conta/rosto'); await carregar(); aviso('Rosto apagado. Para bater o ponto de novo, cadastre o rosto.'); fechar(); }
    catch (x) { setErro(x.message); setOcupado(false); }
  };
  const excluir = async e => {
    e.preventDefault(); setOcupado(true); setErro('');
    try { await Api.post('/conta/excluir', { senha }); await sair(); fechar(); ir('login'); }
    catch (x) { setErro(x.message); setOcupado(false); }
  };

  return (
    <section className="tela">
      <TituloPagina titulo="Conta" texto="Seus dados, sua senha e seus direitos de privacidade." />

      <div className="cartao cartao-pad pilha">
        <h3>Meus dados</h3>
        <dl className="dados-conta">
          <div><dt>Nome</dt><dd>{usuario.nome}</dd></div>
          <div><dt>E-mail</dt><dd>{usuario.email}</dd></div>
          <div><dt>Tipo de conta</dt><dd>{PAPEIS[usuario.tipo]}</dd></div>
          {func && dados && dados.empresa && <div><dt>Empresa</dt><dd>{dados.empresa.nome}</dd></div>}
        </dl>
      </div>

      <div className="cartao cartao-pad pilha">
        <h3>Alterar senha</h3>
        <FormSenha aoConcluir={() => aviso('Senha alterada. As outras sessões foram encerradas.')} />
      </div>

      <div className="cartao cartao-pad pilha">
        <h3>Privacidade e meus dados</h3>
        <p className="suave">Você pode ver e levar uma cópia de tudo o que o TimeTrack guarda sobre você, e pedir a exclusão. <a className="link" href="#/privacidade">Ler a Política de Privacidade</a>.</p>
        <div className="acoes-conta">
          <button id="botao-baixar-dados" className="botao" type="button" onClick={baixar}><Icone n="baixar" /><span>Baixar meus dados</span></button>
          {func && usuario.tem_rosto && <button id="botao-apagar-rosto" className="botao" type="button" onClick={() => setDialogo('rosto')}><Icone n="rosto" /><span>Apagar meu rosto</span></button>}
          {usuario.tipo !== 'admin' && <button id="botao-excluir-conta" className="botao botao-perigo" type="button" onClick={() => setDialogo('excluir')}><Icone n="lixo" /><span>Excluir minha conta</span></button>}
        </div>
      </div>

      <Dialogo aberto={dialogo === 'rosto'} aoFechar={fechar}>
        <div className="formulario">
          <div><h3>Apagar o meu rosto?</h3><p className="suave">Os dados do seu rosto serão apagados do sistema. Você só poderá bater o ponto de novo depois de cadastrar o rosto outra vez. Os registros de ponto já feitos continuam.</p></div>
          {erro && <p className="erro" role="alert">{erro}</p>}
          <div className="dialogo-acoes"><button className="botao" type="button" onClick={fechar}>Cancelar</button><button id="confirmar-apagar-rosto" className="botao botao-perigo" type="button" disabled={ocupado} onClick={apagarRosto}>Apagar rosto</button></div>
        </div>
      </Dialogo>

      <Dialogo aberto={dialogo === 'excluir'} aoFechar={fechar}>
        <form className="formulario" onSubmit={excluir}>
          <div><h3>Excluir a minha conta?</h3>
            <p className="suave">{func ? 'Seu rosto, seu nome e seu e-mail serão apagados. Os registros de ponto continuam com a empresa, sem identificar você, pelo prazo que a lei exige.'
              : 'A conta da empresa e os locais cadastrados serão apagados. Só é possível se não houver funcionários vinculados.'} Não dá para desfazer.</p></div>
          <div className="campo"><label className="rotulo" htmlFor="excluir-senha">Confirme com a sua senha</label>
            <CampoSenha id="excluir-senha" autoComplete="current-password" required value={senha} onChange={e => setSenha(e.target.value)} /></div>
          {erro && <p className="erro" role="alert">{erro}</p>}
          <div className="dialogo-acoes"><button className="botao" type="button" onClick={fechar}>Cancelar</button><button id="confirmar-excluir-conta" className="botao botao-perigo" type="submit" disabled={ocupado}>Excluir para sempre</button></div>
        </form>
      </Dialogo>
    </section>
  );
}

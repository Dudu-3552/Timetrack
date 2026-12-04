import { useState } from 'react';
import { Api } from '../lib/api.js';
import { Calculo } from '../lib/calculo.js';
import { useRota, useAviso } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { Icone, Vazio, Esqueleto, Falha, TituloPagina, Dialogo } from '../ui.jsx';

const TEXTOS = {
  registros: ['Apagar todos os pontos?', 'Todas as entradas e saídas de todas as empresas serão removidas. As contas continuam.'],
  rostos: ['Apagar todos os rostos?', 'Todos os funcionários terão de cadastrar o rosto de novo antes de bater o ponto.'],
  contas: ['Apagar todas as contas?', 'Todas as empresas, funcionários, locais e pontos serão apagados. Só a sua conta de administrador permanece.']
};

function ZonaPerigo({ aoApagar }) {
  const aviso = useAviso();
  const [alvo, setAlvo] = useState(null), [texto, setTexto] = useState(''), [erro, setErro] = useState('');
  const confirmar = async e => {
    e.preventDefault(); setErro('');
    try { const r = await Api.post('/admin/zerar', { o_que: alvo, confirmacao: texto }); setAlvo(null); aviso(`${r.apagados} item(ns) apagado(s).`); aoApagar(); }
    catch (x) { setErro(x.message); }
  };
  return (
    <div className="cartao zona-perigo">
      <div className="cartao-titulo"><h3>Zona de perigo</h3></div>
      <div className="cartao-pad pilha">
        <p className="suave">Ações irreversíveis, só do administrador. A sua conta de administrador nunca é apagada.</p>
        <div className="acoes-topo">
          <button className="botao botao-pequeno botao-perigo" type="button" onClick={() => { setAlvo('registros'); setTexto(''); setErro(''); }}><Icone n="historico" />Apagar todos os pontos</button>
          <button className="botao botao-pequeno botao-perigo" type="button" onClick={() => { setAlvo('rostos'); setTexto(''); setErro(''); }}><Icone n="rosto" />Apagar todos os rostos</button>
          <button className="botao botao-pequeno botao-perigo" type="button" onClick={() => { setAlvo('contas'); setTexto(''); setErro(''); }}><Icone n="lixo" />Apagar todas as contas</button>
        </div>
      </div>
      <Dialogo aberto={!!alvo} aoFechar={() => setAlvo(null)}>
        {alvo && (
          <form className="formulario" onSubmit={confirmar}>
            <div><h3>{TEXTOS[alvo][0]}</h3><p className="suave">{TEXTOS[alvo][1]}</p></div>
            <div className="campo"><label className="rotulo" htmlFor="zerar-texto">Digite APAGAR para confirmar</label>
              <input id="zerar-texto" className="entrada" autoComplete="off" placeholder="APAGAR" required value={texto} onChange={e => setTexto(e.target.value)} /></div>
            <p className="erro" role="alert">{erro}</p>
            <div className="dialogo-acoes"><button className="botao" type="button" onClick={() => setAlvo(null)}>Cancelar</button><button className="botao botao-perigo" type="submit">Apagar de vez</button></div>
          </form>
        )}
      </Dialogo>
    </div>
  );
}

export default function AdminPainel() {
  const { ir } = useRota();
  const { dados, erro, recarregar } = useDados(async () => {
    const [r, rg] = await Promise.all([Api.get('/admin/resumo' + Api.qs({ de: Calculo.inicioDia(Date.now()) })), Api.get('/registros' + Api.qs({ ordem: 'desc', limite: 8 }))]);
    return { r, rg };
  }, [], { intervalo: 30000 });
  const r = dados && dados.r;
  const est = [['Trabalhando agora', r && r.trabalhando_agora, true], ['Empresas', r && r.empresas], ['Funcionários', r && r.funcionarios], ['Administradores', r && r.admins],
    ['Locais', r && r.locais], ['Pontos hoje', r && r.registros_hoje], ['Funcionários sem rosto', r && r.sem_rosto], ['Contas desativadas', r && r.desativadas]];
  return (
    <section className="tela tela-larga">
      <TituloPagina titulo="Painel do administrador" texto="Visão geral de todo o sistema.">
        <button className="botao botao-primario botao-pequeno" type="button" onClick={() => ir('admin-usuarios')}><Icone n="usuario" />Gerenciar usuários</button>
      </TituloPagina>
      {erro && !dados && <Falha erro={erro} tentar={() => recarregar()} />}
      <div className="grade-estat">
        {est.map(([nome, valor, destaque]) => <div key={nome} className={'estat' + (destaque ? ' destaque' : '')}><span>{nome}</span><b>{valor ?? '–'}</b></div>)}
      </div>
      <div className="cartao">
        <div className="cartao-titulo"><h3>Últimos registros de ponto</h3><button className="link" type="button" onClick={() => ir('admin-registros')}>Ver todos</button></div>
        {!dados && !erro && <Esqueleto linhas={3} />}
        {dados && !dados.rg.registros.length && <Vazio icone="historico" titulo="Nenhum registro ainda" texto="Os pontos batidos pelos funcionários aparecem aqui." />}
        {dados && dados.rg.registros.map(x => (
          <div key={x.id} className={'linha-registro tipo-' + x.tipo}>
            <span className="registro-icone"><Icone n={x.tipo === 'entrada' ? 'entrada' : 'saida'} /></span>
            <span className="registro-texto"><b>{x.funcionario_nome || 'Funcionário removido'}</b><span>{x.tipo === 'entrada' ? 'Entrada' : 'Saída'} · {x.local_nome}</span></span>
            <span className="registro-hora">{Calculo.dataCurta(x.data)} {Calculo.hora(x.data)}</span>
          </div>
        ))}
      </div>
      <ZonaPerigo aoApagar={() => recarregar(true)} />
    </section>
  );
}

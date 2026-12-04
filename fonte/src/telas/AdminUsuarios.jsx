import { useEffect, useMemo, useState } from 'react';
import { Api } from '../lib/api.js';
import { useSessao, useRota, useAviso, useConfirmar } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { Icone, Selo, Avatar, Vazio, Esqueleto, Falha, TituloPagina, Dialogo, SeletorCarga, CampoSenha } from '../ui.jsx';
import { Calculo } from '../lib/calculo.js';

const ROTULO = { admin: 'Administrador', empresa: 'Empresa', funcionario: 'Funcionário' };

function FormUsuario({ u, empresas, aoSalvar, aoCancelar, aoExcluir }) {
  const { usuario: eu, carregar, setEmpresaAlvo } = useSessao(), { ir } = useRota(), aviso = useAviso();
  const [f, setF] = useState({ tipo: u ? u.tipo : 'funcionario', nome: u ? u.nome : '', email: u ? u.email : '', senha: '', ativo: u ? u.ativo : true,
    empresa_id: u && u.empresa_id ? String(u.empresa_id) : '', local_id: u && u.local_id ? String(u.local_id) : '', apagar_rosto: false, carga_min: u ? u.carga_min : 480, salario_base: u && u.salario_base != null ? String(u.salario_base) : '' });
  const [locais, setLocais] = useState([]), [erro, setErro] = useState('');
  const mudar = c => e => setF(x => ({ ...x, [c]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  useEffect(() => {
    let vivo = true;
    if (!f.empresa_id) { setLocais([]); return; }
    Api.get('/locais' + Api.qs({ empresa_id: f.empresa_id })).then(r => vivo && setLocais(r.locais)).catch(e => aviso(e.message, 'erro'));
    return () => { vivo = false; };
  }, [f.empresa_id]); // eslint-disable-line

  const salvar = async e => {
    e.preventDefault(); setErro('');
    const corpo = { tipo: f.tipo, nome: f.nome.trim(), email: f.email.trim().toLowerCase(), ativo: f.ativo };
    if (f.senha) corpo.senha = f.senha;
    if (f.tipo === 'funcionario') { corpo.empresa_id = f.empresa_id || null; corpo.local_id = f.local_id || null; corpo.apagar_rosto = f.apagar_rosto; corpo.salario_base = f.salario_base === '' ? null : Number(f.salario_base); }
    if (f.tipo !== 'admin') corpo.carga_min = f.carga_min;
    try {
      if (u) await Api.put(`/admin/usuarios/${u.id}`, corpo); else await Api.post('/admin/usuarios', corpo);
      aviso('Usuário salvo.'); if (u && u.id === eu.id) await carregar();
      aoSalvar();
    } catch (x) { setErro(x.message); }
  };
  const atalho = tela => { setEmpresaAlvo(u.id); ir(tela, { empresaId: u.id }); };

  return (
    <form className="formulario" onSubmit={salvar}>
      <div><h3>{u ? 'Editar usuário' : 'Novo usuário'}</h3><p className="suave">{u ? `Criado em ${new Date(u.criado_em).toLocaleDateString('pt-BR')}` : 'Preencha os dados da nova conta.'}</p></div>
      <div className="campo"><label className="rotulo" htmlFor="u-tipo">Tipo de conta</label>
        <select id="u-tipo" className="entrada" value={f.tipo} onChange={mudar('tipo')}><option value="funcionario">Funcionário</option><option value="empresa">Empresa</option><option value="admin">Administrador</option></select></div>
      <div className="campo"><label className="rotulo" htmlFor="u-nome">{f.tipo === 'empresa' ? 'Nome da empresa' : 'Nome'}</label><input id="u-nome" className="entrada" maxLength={120} required value={f.nome} onChange={mudar('nome')} /></div>
      <div className="campo"><label className="rotulo" htmlFor="u-email">E-mail</label><input id="u-email" className="entrada" type="email" required value={f.email} onChange={mudar('email')} /></div>
      <div className="campo"><label className="rotulo" htmlFor="u-senha">Senha</label><CampoSenha id="u-senha" minLength={8} autoComplete="new-password" required={!u} value={f.senha} onChange={mudar('senha')} />
        <span className="ajuda">{u ? 'Deixe em branco para manter a senha atual.' : 'Mínimo de 8 caracteres. A pessoa troca a senha no primeiro acesso.'}</span></div>
      {f.tipo !== 'admin' && (
        <div className="campo"><label className="rotulo" htmlFor="u-carga">{f.tipo === 'empresa' ? 'Carga horária padrão dos funcionários' : 'Carga horária diária'}</label>
          <SeletorCarga id="u-carga" valor={f.carga_min} aoMudar={m => setF(x => ({ ...x, carga_min: m }))} />
          <span className="ajuda">Máximo de 8 h por dia (jornada normal no Brasil). O que passar disso é hora extra.</span></div>
      )}
      {f.tipo === 'funcionario' && (
        <div className="formulario">
          <div className="campo"><label className="rotulo" htmlFor="u-empresa">Empresa</label>
            <select id="u-empresa" className="entrada" value={f.empresa_id} onChange={e => setF(x => ({ ...x, empresa_id: e.target.value, local_id: '' }))}>
              <option value="">Sem empresa</option>{empresas.map(e => <option key={e.id} value={e.id}>{e.nome}</option>)}</select></div>
          <div className="campo"><label className="rotulo" htmlFor="u-local">Local de trabalho</label>
            <select id="u-local" className="entrada" disabled={!f.empresa_id} value={f.local_id} onChange={mudar('local_id')}>
              <option value="">Sem local definido</option>{locais.map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}</select></div>
          <div className="campo"><label className="rotulo" htmlFor="u-salario">Salário base mensal (R$)</label>
            <input id="u-salario" className="entrada" type="number" inputMode="decimal" step="0.01" min="1621" placeholder="1621,00" value={f.salario_base} onChange={mudar('salario_base')} />
            <span className="ajuda">Deixe em branco se a empresa ainda não definiu. Mínimo: salário mínimo (R$ 1.621,00).</span></div>
          {u && u.tem_rosto && <label className="caixa-marcar"><input type="checkbox" checked={f.apagar_rosto} onChange={mudar('apagar_rosto')} /> Apagar o rosto cadastrado (o funcionário precisará cadastrar de novo)</label>}
        </div>
      )}
      <label className="caixa-marcar"><input type="checkbox" checked={f.ativo} onChange={mudar('ativo')} /> Conta ativa (pode entrar no sistema)</label>
      {u && u.tipo === 'empresa' && (
        <div className="acoes-topo">
          <button className="botao botao-pequeno" type="button" onClick={() => atalho('empresa-equipe')}>Equipe</button>
          <button className="botao botao-pequeno" type="button" onClick={() => atalho('empresa-locais')}>Locais</button>
          <button className="botao botao-pequeno" type="button" onClick={() => atalho('relatorio')}>Relatório</button>
        </div>
      )}
      <p className="erro" role="alert">{erro}</p>
      <div className="dialogo-acoes"><button className="botao" type="button" onClick={aoCancelar}>Cancelar</button><button className="botao botao-primario" type="submit">Salvar</button></div>
      {u && <button className="botao botao-perigo" type="button" onClick={() => aoExcluir(u)}><Icone n="lixo" />Excluir conta</button>}
    </form>
  );
}

export default function AdminUsuarios() {
  const aviso = useAviso(), confirmar = useConfirmar();
  const { dados, erro, recarregar } = useDados(() => Api.get('/admin/usuarios'), []);
  const [tipo, setTipo] = useState(''), [busca, setBusca] = useState(''), [editando, setEditando] = useState(undefined);
  const todos = dados ? dados.usuarios : [];
  const empresas = useMemo(() => todos.filter(u => u.tipo === 'empresa'), [todos]);
  const lista = useMemo(() => {
    const b = busca.trim().toLowerCase();
    return todos.filter(u => (!tipo || u.tipo === tipo) && (!b || u.nome.toLowerCase().includes(b) || u.email.toLowerCase().includes(b)));
  }, [todos, tipo, busca]);

  const excluir = async u => {
    setEditando(undefined);
    const extra = u.tipo === 'empresa' ? ' Os funcionários dela ficam sem empresa e os locais são apagados.' : u.tipo === 'funcionario' ? ' Os registros de ponto dele também serão apagados.' : '';
    if (!await confirmar(`Excluir ${u.nome}?`, 'Essa ação não pode ser desfeita.' + extra, 'Excluir conta')) return;
    try { await Api.del(`/admin/usuarios/${u.id}`); aviso('Conta excluída.'); recarregar(true); } catch (e) { aviso(e.message, 'erro'); }
  };

  return (
    <section className="tela tela-larga">
      <TituloPagina titulo="Usuários" texto="Crie, edite, desative ou exclua qualquer conta do sistema.">
        <button className="botao botao-primario botao-pequeno" type="button" onClick={() => setEditando(null)}><Icone n="mais" />Novo usuário</button>
      </TituloPagina>
      <div className="barra-filtros">
        <input className="entrada" type="search" placeholder="Buscar por nome ou e-mail" aria-label="Buscar usuário" value={busca} onChange={e => setBusca(e.target.value)} />
        <div className="segmentos" role="group" aria-label="Filtrar por tipo">
          {[['', 'Todos'], ['empresa', 'Empresas'], ['funcionario', 'Funcionários'], ['admin', 'Admins']].map(([t, nome]) => <button key={t} type="button" className={t === tipo ? 'ativo' : ''} onClick={() => setTipo(t)}>{nome}</button>)}
        </div>
      </div>
      {erro && <Falha erro={erro} tentar={() => recarregar()} />}
      {!dados && !erro && <Esqueleto linhas={5} />}
      {dados && (
        <div className="cartao"><div className="lista">
          {!lista.length && <Vazio icone="busca" titulo="Nenhum usuário encontrado" texto="Ajuste a busca ou o filtro." />}
          {lista.map(u => (
            <div key={u.id} className="item clicavel" tabIndex={0} role="button" aria-label={`Editar ${u.nome}`} onClick={() => setEditando(u)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditando(u); } }}>
              <div className="item-info"><Avatar nome={u.nome} tipo={u.tipo} /><div><b>{u.nome}</b><span className="suave">{u.email}</span></div></div>
              <div className="item-extra suave" style={{ fontSize: '.875rem' }}>
                {u.tipo === 'funcionario' ? (u.empresa_nome ? `${u.empresa_nome} · ${Calculo.horasCarga(u.carga_min)}/dia${u.local_nome ? ' · ' + u.local_nome : ''}` : 'Sem empresa') : u.tipo === 'empresa' ? `Código ${u.codigo || ''}` : ''}</div>
              <Selo tipo={u.tipo === 'admin' ? 'aviso' : u.tipo === 'empresa' ? 'cor' : ''}>{ROTULO[u.tipo]}</Selo>
              {!u.ativo && <Selo tipo="erro">Desativada</Selo>}
              <div className="item-acoes"><span className="botao-icone pequeno" aria-hidden="true"><Icone n="lapis" /></span></div>
            </div>
          ))}
        </div></div>
      )}
      <Dialogo aberto={editando !== undefined} aoFechar={() => setEditando(undefined)}>
        {editando !== undefined && <FormUsuario u={editando} empresas={empresas} aoCancelar={() => setEditando(undefined)} aoExcluir={excluir} aoSalvar={() => { setEditando(undefined); recarregar(true); }} />}
      </Dialogo>
    </section>
  );
}

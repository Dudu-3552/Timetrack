import { useState } from 'react';
import { Api } from '../lib/api.js';
import { Calculo } from '../lib/calculo.js';
import { useSessao, useAviso, useConfirmar } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { Icone, Selo, Vazio, Esqueleto, Falha, TituloPagina, Dialogo } from '../ui.jsx';

// Sinais que o servidor marca no ponto. São INDÍCIOS para conferir, não prova de fraude (podem ser falsos alarmes).
const SINAIS = {
  GPS_SEM_PRECISAO: ['GPS sem precisão', 'O aparelho não informou a precisão do GPS. Localização falsa costuma aparecer assim, mas alguns aparelhos também fazem isso.'],
  COORD_IGUAL: ['Local idêntico', 'A coordenada é exatamente a mesma de outros pontos. O GPS de verdade oscila alguns metros a cada leitura.'],
  TURNO_CURTO: ['Turno muito curto', 'A saída foi registrada menos de 2 minutos depois da entrada.']
};

const paraCampo = ms => { const x = new Date(ms); return `${x.getFullYear()}-${Calculo.p2(x.getMonth() + 1)}-${Calculo.p2(x.getDate())}T${Calculo.p2(x.getHours())}:${Calculo.p2(x.getMinutes())}`; };

function FormRegistro({ r, funcionarios, base, aoSalvar, aoCancelar }) {
  const aviso = useAviso();
  const [f, setF] = useState({ func: r ? String(r.funcionario_id) : (funcionarios[0] ? String(funcionarios[0].id) : ''), tipo: r ? r.tipo : 'entrada', data: paraCampo(r ? r.data : Date.now()) });
  const [erro, setErro] = useState(funcionarios.length ? '' : 'Ainda não há funcionários cadastrados.');
  const mudar = c => e => setF(x => ({ ...x, [c]: e.target.value }));
  const salvar = async e => {
    e.preventDefault(); setErro('');
    const data = new Date(f.data).getTime();
    try {
      if (r) await Api.put(`${base}/${r.id}`, { tipo: f.tipo, data }); else await Api.post(base, { funcionario_id: +f.func, tipo: f.tipo, data });
      aviso('Registro salvo.'); aoSalvar();
    } catch (x) { setErro(x.message); }
  };
  return (
    <form className="formulario" onSubmit={salvar}>
      <div><h3>{r ? 'Editar registro' : 'Novo registro'}</h3><p className="suave">Registros lançados ou alterados aqui ficam marcados como manuais.</p></div>
      <div className="campo"><label className="rotulo" htmlFor="r-func">Funcionário</label>
        <select id="r-func" className="entrada" required disabled={!!r} value={f.func} onChange={mudar('func')}>
          {funcionarios.map(u => <option key={u.id} value={u.id}>{u.nome}{u.empresa_nome ? ' · ' + u.empresa_nome : ''}</option>)}</select></div>
      <div className="campos-2">
        <div className="campo"><label className="rotulo" htmlFor="r-tipo">Tipo</label><select id="r-tipo" className="entrada" value={f.tipo} onChange={mudar('tipo')}><option value="entrada">Entrada</option><option value="saida">Saída</option></select></div>
        <div className="campo"><label className="rotulo" htmlFor="r-data">Data e hora</label><input id="r-data" className="entrada" type="datetime-local" required value={f.data} onChange={mudar('data')} /></div>
      </div>
      <p className="erro" role="alert">{erro}</p>
      <div className="dialogo-acoes"><button className="botao" type="button" onClick={aoCancelar}>Cancelar</button><button className="botao botao-primario" type="submit" disabled={!funcionarios.length}>Salvar</button></div>
    </form>
  );
}

export default function AdminRegistros() {
  const { usuario } = useSessao(), aviso = useAviso(), confirmar = useConfirmar();
  const ehEmpresa = usuario.tipo === 'empresa';                    // a empresa ajusta só os pontos da própria equipe
  const base = ehEmpresa ? '/pontos-manuais' : '/admin/registros';
  const [dia, setDia] = useState(paraCampo(Date.now()).slice(0, 10)), [empresa, setEmpresa] = useState(''), [func, setFunc] = useState('');
  const [editando, setEditando] = useState(undefined);

  const usuarios = useDados(async () => ehEmpresa ? (await Api.get('/funcionarios')).funcionarios : (await Api.get('/admin/usuarios')).usuarios, []);
  const todos = usuarios.dados || [];
  const empresas = todos.filter(u => u.tipo === 'empresa');
  const funcionarios = todos.filter(u => u.tipo === 'funcionario' && (!empresa || u.empresa_id === +empresa));
  const funcAtual = funcionarios.some(u => String(u.id) === func) ? func : '';

  const d0 = dia ? new Date(dia + 'T00:00:00').getTime() : null;
  const { dados, erro, recarregar } = useDados(() => Api.get('/registros' + Api.qs({ empresa_id: empresa, funcionario_id: funcAtual, de: d0, ate: d0 ? Calculo.somarDias(d0, 1) : null, limite: 300 })), [dia, empresa, funcAtual]);
  const registros = dados ? dados.registros : [];

  return (
    <section className="tela tela-larga">
      <TituloPagina titulo={ehEmpresa ? 'Pontos da equipe' : 'Registros de ponto'} texto="Veja, corrija, apague ou lance pontos manualmente.">
        <button className="botao botao-primario botao-pequeno" type="button" onClick={() => setEditando(null)}><Icone n="mais" />Novo registro</button>
      </TituloPagina>
      <div className="barra-filtros">
        <input className="entrada" type="date" aria-label="Dia" value={dia} onChange={e => setDia(e.target.value)} />
        {!ehEmpresa && <select className="entrada" aria-label="Empresa" value={empresa} onChange={e => setEmpresa(e.target.value)}><option value="">Todas as empresas</option>{empresas.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}</select>}
        <select className="entrada" aria-label="Funcionário" value={funcAtual} onChange={e => setFunc(e.target.value)}><option value="">Todos os funcionários</option>{funcionarios.map(u => <option key={u.id} value={u.id}>{u.nome}</option>)}</select>
      </div>
      {erro && <Falha erro={erro} tentar={() => recarregar()} />}
      {!dados && !erro && <Esqueleto linhas={4} />}
      {dados && (
        <div className="cartao"><div className="lista">
          {!registros.length && <Vazio icone="historico" titulo="Nenhum registro" texto="Não há pontos para este filtro. Use “Novo registro” para lançar um." />}
          {registros.map(r => (
            <div className="item" key={r.id}>
              <div className="item-info"><span className="registro-icone" style={r.tipo === 'saida' ? { background: 'var(--superficie-3)', color: 'var(--suave)' } : undefined}><Icone n={r.tipo === 'entrada' ? 'entrada' : 'saida'} /></span>
                <div><b>{r.funcionario_nome || 'Funcionário removido'}</b><span className="suave">{r.tipo === 'entrada' ? 'Entrada' : 'Saída'} · {r.local_nome}{r.distancia != null ? ` · a ${r.distancia} m` : ''}</span></div></div>
              {r.manual ? <Selo tipo="aviso">Manual</Selo> : null}{r.metodo === 'senha' ? <Selo tipo="aviso">Por senha</Selo> : null}
                {(r.alerta ? r.alerta.split(',') : []).map(a => <span key={a} title={SINAIS[a] ? SINAIS[a][1] : ''}><Selo tipo="aviso">{SINAIS[a] ? SINAIS[a][0] : a}</Selo></span>)}
              <span className="registro-hora num">{Calculo.dataCurta(r.data)} {Calculo.hora(r.data)}</span>
              <div className="item-acoes">
                <button className="botao-icone pequeno" type="button" title="Editar" aria-label="Editar registro" onClick={() => setEditando(r)}><Icone n="lapis" /></button>
                <button className="botao-icone pequeno perigo" type="button" title="Apagar" aria-label="Apagar registro"
                  onClick={async () => {
                    if (!await confirmar('Apagar registro?', `${r.tipo === 'entrada' ? 'Entrada' : 'Saída'} de ${r.funcionario_nome} às ${Calculo.hora(r.data)}. Isso muda o tempo trabalhado.`, 'Apagar')) return;
                    try { await Api.del(`${base}/${r.id}`); aviso('Registro apagado.'); recarregar(true); } catch (e) { aviso(e.message, 'erro'); }
                  }}><Icone n="lixo" /></button>
              </div>
            </div>
          ))}
        </div></div>
      )}
      <Dialogo aberto={editando !== undefined} aoFechar={() => setEditando(undefined)}>
        {editando !== undefined && <FormRegistro r={editando} funcionarios={editando ? todos.filter(u => u.tipo === 'funcionario') : todos.filter(u => u.tipo === 'funcionario')} base={base}
          aoCancelar={() => setEditando(undefined)} aoSalvar={() => { setEditando(undefined); recarregar(true); }} />}
      </Dialogo>
    </section>
  );
}

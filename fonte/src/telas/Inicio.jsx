import { useEffect, useState } from 'react';
import { Api } from '../lib/api.js';
import { Calculo, MAX_TURNO, EXTRA_MAX_DIA_MS } from '../lib/calculo.js';
import { Localizacao } from '../lib/localizacao.js';
import { Pagamento } from '../lib/pagamento.js';
import { CartaoSalario } from '../cartaoSalario.jsx';
import { useSessao, useRota, useAgora, useAviso, useAoVivo } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { Icone, Selo, Esqueleto } from '../ui.jsx';

const R_NORMAL = 52, R_EXTRA = 60;
const CIRC = 2 * Math.PI * R_NORMAL, CIRC_EXTRA = 2 * Math.PI * R_EXTRA;

function Vinculo({ aoVincular }) {
  const [codigo, setCodigo] = useState(''), [erro, setErro] = useState(''), aviso = useAviso();
  const enviar = async e => {
    e.preventDefault(); setErro('');
    try { await Api.post('/vincular', { codigo }); aviso('Você entrou na empresa!'); aoVincular(); }
    catch (x) { setErro(x.message); }
  };
  return (
    <form className="cartao cartao-pad formulario" onSubmit={enviar}>
      <div><h3>Entre na sua empresa</h3><p className="suave">Digite o código que a empresa te passou.</p></div>
      <div className="campo"><label className="rotulo" htmlFor="vinculo-codigo">Código da empresa</label>
        <input id="vinculo-codigo" className="entrada" autoComplete="off" autoCapitalize="characters" maxLength={10} placeholder="Ex.: K7M2QX" required value={codigo} onChange={e => setCodigo(e.target.value)} /></div>
      <p className="erro" role="alert">{erro}</p>
      <button className="botao botao-primario" type="submit">Entrar na empresa</button>
    </form>
  );
}

// Situação do GPS em relação ao local de trabalho (atualiza sozinha ao abrir a tela e pelo botão)
function EstadoLocal({ local }) {
  const [s, setS] = useState({ estado: 'verificando', titulo: 'Verificando localização…', texto: '' });
  const [n, setN] = useState(0);
  useEffect(() => {
    let vivo = true;
    setS({ estado: 'verificando', titulo: 'Verificando localização…', texto: '' });
    Localizacao.verificar(local, { alvo: 60, limite: 9000 }).then(r => {
      if (!vivo) return;
      const prec = r.precisao ? ` (precisão ±${r.precisao} m)` : '';
      setS(r.estado === 'ok'
        ? { estado: 'ok', titulo: 'Você está no local de trabalho', texto: `${local.nome} · a ${r.distancia} m de você${prec}.` }
        : { estado: 'fora', titulo: 'Fora do local permitido', texto: `Você está a ${r.distancia} m de ${local.nome}${prec}.` });
    }).catch(e => vivo && setS({ estado: 'erro', titulo: 'Localização indisponível', texto: Localizacao.mensagemErro(e) }));
    return () => { vivo = false; };
  }, [local.id, local.lat, local.lng, n]); // eslint-disable-line
  return (
    <div className="estado-local" data-estado={s.estado}>
      <span className="ponto" />
      <div><b>{s.titulo}</b><p className="suave">{s.texto}</p></div>
      {s.estado !== 'verificando' && <button type="button" className="botao-icone pequeno" aria-label="Verificar de novo" onClick={() => setN(x => x + 1)}><Icone n="busca" /></button>}
    </div>
  );
}

export default function Inicio() {
  const { dados, carregar } = useSessao(), { ir } = useRota(), { assinar } = useAoVivo();
  const agora = useAgora(1000);
  useEffect(() => { carregar(); return assinar(carregar); }, [carregar, assinar]);   // dados novos (empresa, local, carga, próximo ponto)

  const temEmpresa = !!(dados && dados.empresa);
  // Busca desde o início do mês (ou da semana, o que vier antes): dá para mostrar hoje, semana e mês de horas extras
  const regs = useDados(() => {
    const [m0] = Calculo.periodo('mes', Date.now()), [s0] = Calculo.periodo('semana', Date.now());
    return Api.get('/registros' + Api.qs({ de: Math.min(m0, s0) - MAX_TURNO }));
  }, [temEmpresa], { ativo: temEmpresa, intervalo: 60000, aoVivo: true });

  if (!dados) return <section className="tela"><Esqueleto linhas={4} /></section>;
  const u = dados.usuario;
  const primeiroNome = u.nome.split(' ')[0];

  if (!dados.empresa) {
    return (
      <section className="tela">
        <div className="saudacao"><h2>Olá, <span id="nome-usuario">{primeiroNome}</span>!</h2><p className="suave">Falta só vincular a sua conta a uma empresa.</p></div>
        <Vinculo aoVincular={carregar} />
      </section>
    );
  }

  const trabalhando = dados.proximo_tipo === 'saida';
  let pendencia = '';
  if (!u.tem_rosto) pendencia = 'Cadastre o seu rosto para poder bater o ponto.';
  else if (!dados.local) pendencia = 'A sua empresa ainda não definiu o seu local de trabalho. Fale com o responsável.';

  // cronômetro, carga horária e horas extras
  const registros = (regs.dados && regs.dados.registros) || [];
  const hoje0 = Calculo.inicioDia(agora), cargaBase = Calculo.cargaMs(u.carga_min);
  const politica = dados.empresa.pagamento, carga = Calculo.agenda(cargaBase, politica);   // dia sem expediente (folga, fim de semana) espera 0 h
  const ints = Calculo.intervalos(registros, agora);
  const hoje = Calculo.dia(ints, hoje0, carga);
  const [s0, s1] = Calculo.periodo('semana', agora), [m0, m1] = Calculo.periodo('mes', agora);
  const extraSemana = Calculo.extras(ints, carga, s0, s1), extraMes = Calculo.extras(ints, carga, m0, m1);
  const deHoje = registros.filter(r => r.data >= hoje0);
  const primeiraEntrada = deHoje.find(r => r.tipo === 'entrada'), ultimaSaida = [...deHoje].reverse().find(r => r.tipo === 'saida');
  const total = Math.max(hoje.esperado, hoje.trabalhado, 1);
  const semExpediente = hoje.esperado === 0;
  const salario = Pagamento.resumoMes({ ints, cargaMs: cargaBase, salario: u.salario_base, politica, vinculoEm: u.vinculo_em, ref: agora, agora });

  return (
    <section className="tela">
      <div className="saudacao"><h2>Olá, <span id="nome-usuario">{primeiroNome}</span>!</h2><p className="suave">Pronto para registrar o seu ponto?</p></div>

      {pendencia && (
        <div className="faixa-aviso">
          <Icone n="alerta" />
          <div><p>{pendencia}</p>{!u.tem_rosto && <button className="link" type="button" onClick={() => ir('cadastrar-rosto')}>Cadastrar rosto agora</button>}</div>
        </div>
      )}

      <div className="cartao heroi" data-estado={trabalhando ? 'trabalhando' : 'fora'}>
        <div className="cronometro">
          <svg viewBox="0 0 120 120" aria-hidden="true">
            <circle className="anel-fundo" cx="60" cy="60" r={R_NORMAL} />
            <circle className="anel-valor" cx="60" cy="60" r={R_NORMAL} strokeDasharray={CIRC} strokeDashoffset={CIRC * (1 - (hoje.esperado > 0 ? Math.min(1, hoje.normal / hoje.esperado) : 0))} />
            {hoje.extra > 0 && <circle className="anel-extra" cx="60" cy="60" r={R_EXTRA} strokeWidth="3.5" strokeDasharray={CIRC_EXTRA} strokeDashoffset={CIRC_EXTRA * (1 - Math.min(1, hoje.extra / EXTRA_MAX_DIA_MS))} />}
          </svg>
          <div className="cronometro-texto">
            <time id="cron-hoje">{Calculo.hms(hoje.trabalhado)}</time>
            <span>{hoje.extra > 0 ? <span className="extra-hoje">{Calculo.hmExtra(hoje.extra)} de hora extra</span> : semExpediente ? 'dia sem expediente' : `de ${Calculo.horasCarga(u.carga_min)} hoje`}</span>
          </div>
        </div>

        <div className="barra-carga" aria-label="Progresso da carga horária de hoje">
          <div className="barra-carga-trilho">
            <i className="feito" style={{ width: `${(hoje.normal / total) * 100}%` }} />
            <i className="extra" style={{ width: `${(hoje.extra / total) * 100}%` }} />
          </div>
          <div className="barra-carga-legenda">
            <span>Carga de hoje: <b>{semExpediente ? 'folga' : Calculo.horasCarga(u.carga_min)}</b></span>
            {hoje.extra > 0 ? <span className="e-extra">Hora extra {Calculo.hmExtra(hoje.extra)}</span> : <span>{semExpediente ? 'Tudo que trabalhar hoje é hora extra' : hoje.restante ? <>Faltam <b>{Calculo.hm(hoje.restante)}</b></> : 'Carga cumprida'}</span>}
          </div>
        </div>

        <div className="heroi-status">
          <Selo tipo={trabalhando ? 'ok' : ''} ponto>{trabalhando ? `Trabalhando desde ${Calculo.hora(dados.aberto_desde)}` : 'Fora do expediente'}</Selo>
          <span className="suave">{dados.empresa.nome}</span>
        </div>
        <div className="horarios-dia">
          <div><span>Entrada</span><b>{primeiraEntrada ? Calculo.hora(primeiraEntrada.data) : '--:--'}</b></div>
          <div><span>Saída</span><b>{ultimaSaida ? Calculo.hora(ultimaSaida.data) : '--:--'}</b></div>
          <div className={hoje.extra > 0 ? 'e-extra' : ''}><span>Hora extra</span><b>{Calculo.hmExtra(hoje.extra)}</b></div>
        </div>
        <button id="botao-ponto" className="botao botao-primario" type="button" disabled={!!pendencia} onClick={() => ir('verificacao-localizacao', { tipo: dados.proximo_tipo })}>
          <Icone n={trabalhando ? 'saida' : 'entrada'} /><span>{trabalhando ? 'Registrar saída' : 'Registrar entrada'}</span>
        </button>
      </div>

      {hoje.alerta && (
        <div className="faixa-aviso extra" role="status">
          <Icone n="alerta" />
          <p>Hoje você já passou do limite legal de <b>2 horas extras por dia</b> (CLT). Fale com a sua empresa.</p>
        </div>
      )}

      <CartaoSalario resumo={salario} />

      <div className="cartao cartao-pad pilha" id="resumo-extras">
        <div className="cartao-titulo" style={{ padding: 0, border: 0 }}><h3>Horas extras</h3><span className="suave">carga de {Calculo.horasCarga(u.carga_min)} por dia</span></div>
        <div className="trio">
          <div><span>Hoje</span><b style={hoje.extra ? { color: 'var(--extra)' } : undefined}>{Calculo.hmExtra(hoje.extra)}</b></div>
          <div><span>Semana</span><b style={extraSemana ? { color: 'var(--extra)' } : undefined}>{Calculo.hmExtra(extraSemana)}</b></div>
          <div><span>Mês</span><b style={extraMes ? { color: 'var(--extra)' } : undefined}>{Calculo.hmExtra(extraMes)}</b></div>
        </div>
        <p className="ajuda">Hora extra é o que passa da sua carga horária no dia; em dia sem expediente (fim de semana ou folga da empresa), tudo o que você trabalha é hora extra. Calculado a partir dos seus registros de ponto.</p>
      </div>

      {u.tem_rosto && <button className="link centro" type="button" onClick={() => ir('cadastrar-rosto')}>Atualizar meu rosto cadastrado</button>}
      {dados.local && <EstadoLocal local={dados.local} />}
    </section>
  );
}

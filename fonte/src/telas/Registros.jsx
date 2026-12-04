import { Api } from '../lib/api.js';
import { Calculo, MAX_TURNO } from '../lib/calculo.js';
import { useSessao } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { Icone, Selo, Vazio, Esqueleto, Falha, TituloPagina } from '../ui.jsx';

export default function Registros() {
  const { usuario, dados: sessao } = useSessao();
  const { dados, erro, recarregar } = useDados(() => Api.get('/registros' + Api.qs({ de: Date.now() - 90 * 864e5 - MAX_TURNO })), [], { aoVivo: true });
  const agora = Date.now(), carga = Calculo.agenda(Calculo.cargaMs(usuario.carga_min), sessao && sessao.empresa && sessao.empresa.pagamento);
  if (erro) return <section className="tela"><TituloPagina titulo="Meus registros" /><Falha erro={erro} tentar={() => recarregar()} /></section>;
  if (!dados) return <section className="tela"><TituloPagina titulo="Meus registros" /><Esqueleto linhas={4} /></section>;

  const { registros } = dados, ints = Calculo.intervalos(registros, agora);
  // Agrupa por dia (mais recente primeiro)
  const dias = new Map();
  for (const r of [...registros].reverse()) {
    const k = Calculo.inicioDia(r.data);
    if (!dias.has(k)) dias.set(k, []);
    dias.get(k).push(r);
  }
  return (
    <section className="tela">
      <TituloPagina titulo="Meus registros" texto={`Suas entradas, saídas e horas extras · carga de ${Calculo.horasCarga(usuario.carga_min)} por dia.`} />
      <div className="cartao cartao-pad">
        <div className="trio">
          {[['dia', 'Hoje'], ['semana', 'Semana'], ['mes', 'Mês']].map(([p, nome]) => {
            const [i, f] = Calculo.periodo(p, agora), extra = Calculo.extras(ints, carga, i, f);
            return <div key={p}><span>{nome}</span><b>{Calculo.hm(Calculo.total(ints, i, f))}</b><small>{extra > 0 ? `${Calculo.hmExtra(extra)} extra` : ''}</small></div>;
          })}
        </div>
      </div>
      <div className="pilha">
        {!registros.length && <div className="cartao"><Vazio icone="historico" titulo="Nenhum registro ainda" texto="Seus pontos de entrada e saída vão aparecer aqui." /></div>}
        {[...dias].map(([dia0, itens]) => {
          const d = Calculo.dia(ints, dia0, carga);
          return (
            <section key={dia0} className="cartao dia">
              <div className="dia-cabecalho"><b>{Calculo.diaExtenso(dia0)}</b>
                <span className="dia-total">{d.trabalhado ? Calculo.hm(d.trabalhado) : ''}{d.extra > 0 && <Selo tipo="extra">{Calculo.hmExtra(d.extra)} extra</Selo>}</span></div>
              {itens.map(r => (
                <div key={r.id} className={'linha-registro tipo-' + r.tipo}>
                  <span className="registro-icone"><Icone n={r.tipo === 'entrada' ? 'entrada' : 'saida'} /></span>
                  <span className="registro-texto"><b>{r.tipo === 'entrada' ? 'Entrada' : 'Saída'}</b><span>{r.local_nome || ''}{r.metodo === 'senha' ? ' · confirmado por senha' : ''}</span></span>
                  <span className="registro-hora">{Calculo.hora(r.data)}</span>
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </section>
  );
}

import { useEffect } from 'react';
import { Calculo } from '../lib/calculo.js';
import { useRota } from '../contexto.jsx';
import { Cabecalho } from '../ui.jsx';

export default function PontoRegistrado({ params }) {
  const { ir } = useRota();
  const r = params && params.registro;
  useEffect(() => { if (!r) ir('inicio', {}, { trocar: true }); }, []); // eslint-disable-line
  if (!r) return null;
  const tipo = r.tipo === 'entrada' ? 'Entrada' : 'Saída';
  return (
    <section className="tela tela-sucesso">
      <Cabecalho titulo="Ponto registrado" voltar={() => ir('inicio')} />
      <div className="selo-ok" aria-hidden="true">
        <svg viewBox="0 0 120 120"><circle className="selo-anel" cx="60" cy="60" r="54" transform="rotate(-90 60 60)" /><path className="selo-marca" d="M38 62l15 15 30-32" /></svg>
      </div>
      <div className="texto-centro">
        <h2>Ponto registrado com sucesso!</h2>
        <p id="texto-sucesso" className="suave">Seu ponto de {tipo.toLowerCase()} foi registrado.</p>
      </div>
      <dl className="detalhes">
        <dt>Tipo de registro</dt><dd id="registro-tipo">{tipo}</dd>
        <dt>Data e hora</dt><dd>{new Date(r.data).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' })}</dd>
        <dt>Local</dt><dd>{r.local_nome}</dd>
        {r.turno_ms ? <><dt>Tempo neste turno</dt><dd>{Calculo.hm(r.turno_ms)}</dd></> : null}
        {r.metodo === 'senha' ? <><dt>Confirmação</dt><dd>Pela senha</dd></> : null}
      </dl>
      <div className="acoes-coluna">
        <button className="botao botao-primario" type="button" onClick={() => ir('registros')}>Ver meus registros</button>
        <button className="botao" type="button" onClick={() => ir('inicio')}>Voltar ao início</button>
      </div>
    </section>
  );
}

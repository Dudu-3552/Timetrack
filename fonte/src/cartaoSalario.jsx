// Peças que mostram o salário do mês em tempo real (funcionário: cartão completo · empresa: linha compacta).
import { Calculo } from './lib/calculo.js';
import { brl } from './lib/pagamento.js';
import { Icone } from './ui.jsx';

export const nomeMes = t => { const m = new Date(t).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return m.charAt(0).toUpperCase() + m.slice(1); };

// Cartão do funcionário: total previsto + de onde ele vem (base, horas extras, descontos)
export function CartaoSalario({ resumo: r, titulo = 'Meu salário', textoSemSalario }) {
  if (!r.definido) {
    return (
      <div className="cartao cartao-pad pilha cartao-salario" id="resumo-salario">
        <div className="cartao-titulo" style={{ padding: 0, border: 0 }}><h3>{titulo}</h3></div>
        <p className="suave">{textoSemSalario || 'A sua empresa ainda não definiu o seu salário base. Quando definir, o valor aparece aqui e acompanha as suas horas em tempo real.'}</p>
      </div>
    );
  }
  return (
    <div className="cartao cartao-pad pilha cartao-salario" id="resumo-salario">
      <div className="cartao-titulo" style={{ padding: 0, border: 0 }}><h3>{titulo}</h3><span className="suave">{nomeMes(r.inicio)}</span></div>
      <div className="salario-total">
        <span>Total previsto no mês</span>
        <b id="salario-total" aria-live="off">{brl(r.total)}</b>
      </div>
      <dl className="salario-linhas">
        <div><dt>Salário base</dt><dd id="salario-base">{brl(r.base)}</dd></div>
        <div className="mais"><dt>Horas extras<small>{r.extraPagoMs > 0 ? `${Calculo.hm(r.extraPagoMs)} × ${brl(r.valorHoraExtra)} por hora` : 'nenhuma hora extra paga até agora'}</small></dt><dd id="salario-extras">+ {brl(r.valorExtras)}</dd></div>
        {r.descontoAtivo && <div className="menos"><dt>Descontos<small>{r.descontoMs > 0 ? `${Calculo.hm(r.descontoMs)} não trabalhadas × ${brl(r.valorHoraDesconto)} por hora` : 'nenhuma hora não trabalhada a descontar'}</small></dt><dd id="salario-descontos">− {brl(r.valorDescontos)}</dd></div>}
      </dl>
      {r.compensadoMs > 0 && (
        <p className="ajuda"><Icone n="ok" className="mini" /> <b>{Calculo.hm(r.compensadoMs)}</b> das suas horas extras cobriram horas não trabalhadas: viram horário normal, por isso não são descontadas (nem pagas como extra).</p>
      )}
      {r.descontoAtivo && r.descontoMs > 0 && <p className="ajuda">As horas extras que você fizer neste mês cobrem essas horas antes de qualquer desconto.</p>}
      <p className="ajuda">Hora normal: {brl(r.valorHora)}. O valor se atualiza sozinho a cada hora trabalhada; é uma <b>previsão</b>, o valor final é o da folha de pagamento da empresa.</p>
    </div>
  );
}

// Linha do cartão de cada funcionário no painel da empresa
export function SalarioCompacto({ resumo: r }) {
  if (!r.definido) return <div className="salario-compacto sem"><span>Salário do mês</span><b>não definido</b></div>;
  return (
    <div className="salario-compacto">
      <span>Salário do mês</span>
      <b>{brl(r.total)}</b>
      {(r.valorExtras > 0 || r.valorDescontos > 0) && (
        <small>{r.valorExtras > 0 && <i className="mais">+ {brl(r.valorExtras)}</i>}{r.valorDescontos > 0 && <i className="menos">− {brl(r.valorDescontos)}</i>}</small>
      )}
    </div>
  );
}

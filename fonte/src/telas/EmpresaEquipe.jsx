import { useEffect, useState } from 'react';
import { Api } from '../lib/api.js';
import { Calculo } from '../lib/calculo.js';
import { useRota, useAviso, useConfirmar } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { useEmpresaAlvo } from '../seletor.jsx';
import { Icone, Selo, Avatar, Vazio, Esqueleto, Falha, TituloPagina, SeletorCarga, copiarTexto } from '../ui.jsx';

// Carga horária padrão da empresa (vale para quem entrar depois) + botão para aplicar a todos agora
function CargaPadrao({ empresa, qs, aviso, confirmar, aoMudar }) {
  const [valor, setValor] = useState(empresa.carga_min);
  useEffect(() => setValor(empresa.carga_min), [empresa.carga_min]);
  const salvar = async todos => {
    if (todos && !await confirmar(`Aplicar ${Calculo.horasCarga(valor)} por dia a todos?`, 'A carga horária de TODOS os funcionários da empresa será trocada. As horas extras passam a ser calculadas com a nova carga.', 'Aplicar a todos')) return;
    try { const r = await Api.put('/empresa/carga' + qs, { carga_min: valor, aplicar_todos: todos }); aviso(todos ? `Carga de ${Calculo.horasCarga(valor)} aplicada a ${r.atualizados} funcionário(s).` : 'Carga padrão salva.'); aoMudar(); }
    catch (e) { aviso(e.message, 'erro'); }
  };
  return (
    <div className="cartao cartao-carga">
      <div className="texto">
        <b>Carga horária diária</b>
        <p className="suave">Padrão para os novos funcionários. O máximo é de <b>8 horas por dia</b> (jornada normal no Brasil): o que o funcionário trabalhar além da carga definida conta como <b>hora extra</b> (até 2 h por dia pela CLT).</p>
      </div>
      <div className="acoes-topo">
        <SeletorCarga id="carga-padrao" rotulo="Carga horária padrão" valor={valor} aoMudar={setValor} />
        <button className="botao botao-pequeno" type="button" disabled={valor === empresa.carga_min} onClick={() => salvar(false)}>Salvar padrão</button>
        <button className="botao botao-pequeno" type="button" onClick={() => salvar(true)}>Aplicar a todos</button>
      </div>
    </div>
  );
}

export default function EmpresaEquipe() {
  const { ir } = useRota(), aviso = useAviso(), confirmar = useConfirmar();
  const { empresaId, pronto, seletor, qs } = useEmpresaAlvo();
  const { dados, erro, recarregar } = useDados(async () => {
    const [eq, lc] = await Promise.all([Api.get('/funcionarios' + qs), Api.get('/locais' + qs)]);
    return { eq, lc };
  }, [empresaId], { ativo: pronto && !!empresaId, aoVivo: true });

  const agir = async (fn, ok) => { try { await fn(); if (ok) aviso(ok); recarregar(true); } catch (e) { aviso(e.message, 'erro'); recarregar(true); } };

  return (
    <section className="tela tela-larga">
      <TituloPagina titulo="Equipe" texto="Defina a carga horária e o local de cada funcionário, suspenda acessos e apague rostos para recadastro.">
        <button className="botao botao-pequeno" type="button" onClick={() => ir('empresa-pagamento')}><Icone n="dinheiro" />Salários</button>
        <button className="botao botao-pequeno" type="button" onClick={() => ir('empresa-locais')}><Icone n="pino" />Locais</button>
        <button className="botao botao-pequeno" type="button" onClick={() => ir('relatorio')}><Icone n="relatorio" />Relatórios</button>
      </TituloPagina>
      {seletor}

      {!empresaId && pronto && <div className="cartao"><Vazio icone="predio" titulo="Escolha uma empresa" texto="Selecione uma empresa acima para ver a equipe." /></div>}
      {erro && <Falha erro={erro} tentar={() => recarregar()} />}
      {empresaId && !dados && !erro && <Esqueleto linhas={4} />}

      {dados && (
        <>
          <CargaPadrao empresa={dados.eq.empresa} qs={qs} aviso={aviso} confirmar={confirmar} aoMudar={() => recarregar(true)} />
          <div className="cartao cartao-codigo">
            <div className="texto"><b>Código da empresa</b><p className="suave">Novos funcionários entram com este código.</p></div>
            <span className="codigo">{dados.eq.empresa.codigo || '------'}</span>
            <button className="botao botao-pequeno" type="button" onClick={() => copiarTexto(dados.eq.empresa.codigo || '', aviso)}><Icone n="copiar" />Copiar</button>
          </div>

          <div className="cartao">
            <div className="lista">
              {!dados.eq.funcionarios.length && <Vazio icone="equipe" titulo="Nenhum funcionário ainda" texto="Passe o código da empresa para a sua equipe criar a conta como funcionário." />}
              {dados.eq.funcionarios.map(f => (
                <div className="item" key={f.id}>
                  <div className="item-info"><Avatar nome={f.nome} /><div><b>{f.nome}</b><span className="suave">{f.email}</span></div></div>
                  <div className="item-extra" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <SeletorCarga valor={f.carga_min} rotulo={`Carga horária de ${f.nome}`}
                      aoMudar={m => agir(() => Api.put(`/funcionarios/${f.id}` + qs, { carga_min: m }), `Carga de ${f.nome.split(' ')[0]}: ${Calculo.horasCarga(m)} por dia.`)} />
                    <select className="entrada compacto" aria-label={`Local de trabalho de ${f.nome}`} value={f.local_id ?? ''}
                      onChange={e => agir(() => Api.put(`/funcionarios/${f.id}` + qs, { local_id: e.target.value || null }), 'Local de trabalho atualizado.')}>
                      <option value="">Sem local definido</option>
                      {dados.lc.locais.map(l => <option key={l.id} value={l.id}>{l.nome}</option>)}
                    </select>
                  </div>
                  {!f.ativo && <Selo tipo="erro">Suspenso</Selo>}{!f.tem_rosto && <Selo tipo="aviso">Sem rosto</Selo>}{f.salario_base == null && <Selo tipo="aviso">Sem salário</Selo>}
                  <div className="item-acoes">
                    <button className="botao-icone pequeno" type="button" title={f.ativo ? 'Suspender acesso' : 'Reativar acesso'} aria-label={`${f.ativo ? 'Suspender' : 'Reativar'} ${f.nome}`}
                      onClick={async () => {
                        if (f.ativo && !await confirmar(`Suspender ${f.nome}?`, 'Ele não conseguirá entrar nem bater ponto até você reativar o acesso. Os registros continuam guardados.', 'Suspender')) return;
                        agir(() => Api.put(`/funcionarios/${f.id}` + qs, { ativo: !f.ativo }), f.ativo ? 'Acesso suspenso.' : 'Acesso reativado.');
                      }}><Icone n={f.ativo ? 'pausa' : 'play'} /></button>
                    {f.tem_rosto && (
                      <button className="botao-icone pequeno" type="button" title="Apagar rosto cadastrado" aria-label={`Apagar o rosto de ${f.nome}`}
                        onClick={async () => {
                          if (!await confirmar(`Apagar o rosto de ${f.nome}?`, 'Ele não poderá bater ponto até cadastrar o rosto de novo (na tela inicial dele).', 'Apagar rosto')) return;
                          agir(() => Api.put(`/funcionarios/${f.id}` + qs, { apagar_rosto: true }), 'Rosto apagado.');
                        }}><Icone n="rosto" /></button>
                    )}
                    <button className="botao-icone pequeno perigo" type="button" title="Remover da empresa" aria-label={`Remover ${f.nome} da empresa`}
                      onClick={async () => {
                        if (!await confirmar(`Remover ${f.nome}?`, 'O funcionário sai da sua empresa e deixa de bater ponto aqui. Os registros antigos continuam guardados.', 'Remover')) return;
                        agir(() => Api.del(`/funcionarios/${f.id}` + qs), 'Funcionário removido.');
                      }}><Icone n="lixo" /></button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

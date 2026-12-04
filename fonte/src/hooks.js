import { useCallback, useEffect, useRef, useState } from 'react';
import { useAoVivo } from './contexto.jsx';

// Carrega dados de forma reativa: { dados, erro, carregando, recarregar }.
//  • roda de novo quando `deps` mudam; `intervalo` (ms) atualiza sozinho em segundo plano
//  • enquanto recarrega, mantém os dados antigos na tela (sem piscar)
//  • ignora respostas atrasadas e não mexe no estado depois que a tela foi fechada
export function useDados(buscar, deps = [], { intervalo, ativo = true, aoVivo = false } = {}) {
  const tempoReal = useAoVivo();
  const [estado, setEstado] = useState({ dados: null, erro: null, carregando: true });
  const fn = useRef(buscar); fn.current = buscar;
  const vivo = useRef(true), ordem = useRef(0);

  const recarregar = useCallback(async silencioso => {
    const minha = ++ordem.current;
    if (!silencioso) setEstado(e => ({ ...e, carregando: true, erro: null }));
    try {
      const dados = await fn.current();
      if (vivo.current && minha === ordem.current) setEstado({ dados, erro: null, carregando: false });
    } catch (e) {
      if (vivo.current && minha === ordem.current) setEstado(s => ({ dados: silencioso ? s.dados : null, erro: e.message, carregando: false }));
    }
  }, []);

  useEffect(() => { vivo.current = true; if (ativo) recarregar(); return () => { vivo.current = false; }; }, [ativo, ...deps]); // eslint-disable-line
  useEffect(() => {
    if (!intervalo || !ativo) return;
    const t = setInterval(() => recarregar(true), intervalo);
    return () => clearInterval(t);
  }, [intervalo, ativo, recarregar]);
  // Servidor avisou que algo mudou → busca de novo na hora (sem piscar a tela)
  useEffect(() => {
    if (!aoVivo || !ativo) return;
    return tempoReal.assinar(() => recarregar(true));
  }, [aoVivo, ativo, tempoReal, recarregar]);
  return { ...estado, recarregar, ligado: tempoReal.ligado };
}

// Estado persistente simples em sessionStorage (ex.: filtros que sobrevivem a recarregar a página)
export function useLembrar(chave, inicial) {
  const [valor, setValor] = useState(() => { try { const v = sessionStorage.getItem(chave); return v === null ? inicial : JSON.parse(v); } catch { return inicial; } });
  useEffect(() => { try { sessionStorage.setItem(chave, JSON.stringify(valor)); } catch { /* ignora */ } }, [chave, valor]);
  return [valor, setValor];
}

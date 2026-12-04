import { useState } from 'react';
import { Api } from '../lib/api.js';
import { Localizacao } from '../lib/localizacao.js';
import { useAviso, useConfirmar } from '../contexto.jsx';
import { useDados } from '../hooks.js';
import { useEmpresaAlvo } from '../seletor.jsx';
import { Icone, Selo, Vazio, Esqueleto, Falha, TituloPagina, Dialogo } from '../ui.jsx';

// Formulário de local. Três jeitos de informar a posição: GPS do aparelho, endereço (busca) ou colar “lat, lng”
function FormLocal({ local, aoSalvar, aoCancelar, qs }) {
  const [f, setF] = useState({ nome: local ? local.nome : '', endereco: local ? local.endereco : '', lat: local ? String(local.lat) : '', lng: local ? String(local.lng) : '', raio: local ? String(local.raio) : '100' });
  const [erro, setErro] = useState(''), [info, setInfo] = useState(''), [ocupado, setOcupado] = useState(''), [colar, setColar] = useState('');
  const aviso = useAviso();
  const mudar = c => e => setF(x => ({ ...x, [c]: e.target.value }));

  const usarGps = async () => {
    setOcupado('gps'); setErro(''); setInfo('Obtendo a localização… (se o navegador pedir, permita)');
    try {
      const { coords: c } = await Localizacao.obter({ alvo: 25, limite: 15000 });
      setF(x => ({ ...x, lat: c.latitude.toFixed(6), lng: c.longitude.toFixed(6) }));
      setInfo(`Localização capturada (precisão de ±${Math.round(c.accuracy)} m).${c.accuracy > 100 ? ' A precisão está baixa: para mais exatidão, use o celular no local.' : ''}`);
    } catch (e) { setInfo(''); const x = Localizacao.explicar(e); setErro(`${x.titulo}. ${x.texto} ${x.passos.join(' ')}`); }
    setOcupado('');
  };
  const buscar = async () => {
    const termo = f.endereco.trim();
    if (!termo) { setErro('Digite o endereço (rua, número, cidade) para buscar.'); return; }
    setOcupado('busca'); setErro(''); setInfo('Procurando o endereço…');
    try { const r = await Localizacao.buscarEndereco(termo); setF(x => ({ ...x, lat: r.lat.toFixed(6), lng: r.lng.toFixed(6) })); setInfo(`Encontrado: ${r.nome}`); }
    catch (e) { setInfo(''); setErro(e.message); }
    setOcupado('');
  };
  const aoColar = v => {
    setColar(v);
    const c = Localizacao.lerCoordenadas(v);
    if (c) { setF(x => ({ ...x, lat: String(c.lat), lng: String(c.lng) })); setInfo('Coordenadas lidas.'); setErro(''); }
  };
  const salvar = async e => {
    e.preventDefault(); setErro('');
    const corpo = { nome: f.nome.trim(), endereco: f.endereco.trim(), lat: f.lat, lng: f.lng, raio: f.raio };
    try {
      if (local) await Api.put(`/locais/${local.id}` + qs, corpo); else await Api.post('/locais' + qs, corpo);
      aviso('Local salvo.'); aoSalvar();
    } catch (x) { setErro(x.message); }
  };

  return (
    <form className="formulario" onSubmit={salvar}>
      <div><h3>{local ? 'Editar local' : 'Novo local'}</h3><p className="suave">Estando no local, toque em “Usar minha localização atual”. Ou busque o endereço, cole as coordenadas do Google Maps ou digite.</p></div>
      <div className="campo"><label className="rotulo" htmlFor="local-nome">Nome do local</label><input id="local-nome" className="entrada" placeholder="Ex.: Matriz" maxLength={80} required value={f.nome} onChange={mudar('nome')} /></div>
      <div className="campo"><label className="rotulo" htmlFor="local-endereco">Endereço (opcional)</label>
        <div className="linha-campo"><input id="local-endereco" className="entrada" autoComplete="street-address" maxLength={200} value={f.endereco} onChange={mudar('endereco')} />
          <button className="botao botao-pequeno" type="button" onClick={buscar} disabled={!!ocupado}><Icone n="busca" />Buscar</button></div></div>
      <button className="botao" type="button" onClick={usarGps} disabled={!!ocupado}><Icone n="pino" />{ocupado === 'gps' ? 'Obtendo localização…' : 'Usar minha localização atual'}</button>
      <div className="campo"><label className="rotulo" htmlFor="local-colar">Colar coordenadas</label><input id="local-colar" className="entrada" placeholder="-7.0949, -41.4726" value={colar} onChange={e => aoColar(e.target.value)} />
        <span className="ajuda">No Google Maps, clique com o botão direito no ponto e copie os números do topo do menu.</span></div>
      <div className="campos-2">
        <div className="campo"><label className="rotulo" htmlFor="local-lat">Latitude</label><input id="local-lat" className="entrada" type="number" step="any" min="-90" max="90" required value={f.lat} onChange={mudar('lat')} /></div>
        <div className="campo"><label className="rotulo" htmlFor="local-lng">Longitude</label><input id="local-lng" className="entrada" type="number" step="any" min="-180" max="180" required value={f.lng} onChange={mudar('lng')} /></div>
      </div>
      <div className="campo"><label className="rotulo" htmlFor="local-raio">Raio permitido (metros)</label><input id="local-raio" className="entrada" type="number" min="20" max="5000" step="10" required value={f.raio} onChange={mudar('raio')} />
        <span className="ajuda">Em computadores sem GPS a precisão costuma ser de 30 a 100 m: prefira 100 m ou mais.</span></div>
      {info && <p className="ajuda" role="status">{info}</p>}
      <p className="erro" role="alert">{erro}</p>
      <div className="dialogo-acoes"><button className="botao" type="button" onClick={aoCancelar}>Cancelar</button><button className="botao botao-primario" type="submit">Salvar local</button></div>
    </form>
  );
}

export default function EmpresaLocais() {
  const aviso = useAviso(), confirmar = useConfirmar();
  const { empresaId, pronto, seletor, qs } = useEmpresaAlvo();
  const { dados, erro, recarregar } = useDados(() => Api.get('/locais' + qs), [empresaId], { ativo: pronto && !!empresaId });
  const [editando, setEditando] = useState(undefined);        // undefined = fechado · null = novo · objeto = editar
  const locais = dados ? dados.locais : [];

  return (
    <section className="tela tela-larga">
      <TituloPagina titulo="Locais de trabalho" texto="O ponto só é aceito dentro do raio do local escolhido para cada funcionário.">
        <button className="botao botao-primario botao-pequeno" type="button" disabled={!empresaId} onClick={() => setEditando(null)}><Icone n="mais" />Novo local</button>
      </TituloPagina>
      {seletor}
      {erro && <Falha erro={erro} tentar={() => recarregar()} />}
      {!dados && !erro && empresaId && <Esqueleto linhas={3} />}
      <div className="cartao">
        {!empresaId && pronto && <Vazio icone="predio" titulo="Escolha uma empresa" texto="Selecione uma empresa acima." />}
        {empresaId && dados && !locais.length && <Vazio icone="pino" titulo="Nenhum local cadastrado" texto="Cadastre o primeiro local de trabalho. Ele vale automaticamente para os funcionários sem local." />}
        {locais.map(l => (
          <div className="cartao-local-lista" key={l.id}>
            <span className="acao-icone"><Icone n="pino" /></span>
            <div className="item-info" style={{ flex: '1 1 220px' }}><div><b>{l.nome}</b><span className="suave">{l.endereco || `${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}`}</span></div></div>
            <Selo tipo="cor">Raio {l.raio} m</Selo>
            <Selo>{l.funcionarios} {l.funcionarios === 1 ? 'funcionário' : 'funcionários'}</Selo>
            <div className="item-acoes">
              <button className="botao-icone pequeno" type="button" title="Editar" aria-label={`Editar ${l.nome}`} onClick={() => setEditando(l)}><Icone n="lapis" /></button>
              <button className="botao-icone pequeno perigo" type="button" title="Excluir" aria-label={`Excluir ${l.nome}`}
                onClick={async () => {
                  if (!await confirmar(`Excluir ${l.nome}?`, l.funcionarios ? `${l.funcionarios} funcionário(s) ficarão sem local de trabalho até você escolher outro.` : 'Esse local será removido.', 'Excluir')) return;
                  try { await Api.del(`/locais/${l.id}` + qs); aviso('Local excluído.'); recarregar(true); } catch (e) { aviso(e.message, 'erro'); }
                }}><Icone n="lixo" /></button>
            </div>
          </div>
        ))}
      </div>
      <Dialogo aberto={editando !== undefined} aoFechar={() => setEditando(undefined)}>
        {editando !== undefined && <FormLocal local={editando} qs={qs} aoCancelar={() => setEditando(undefined)} aoSalvar={() => { setEditando(undefined); recarregar(true); }} />}
      </Dialogo>
    </section>
  );
}

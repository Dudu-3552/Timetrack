import { useEffect, useRef, useState } from 'react';
import { Api, dormir } from '../lib/api.js';
import { Facial } from '../lib/facial.js';
import { useSessao, useRota } from '../contexto.jsx';
import { Cabecalho } from '../ui.jsx';
import { useCamera, useTravarPagina, PainelCamera, Etapas, Dicas } from '../camera.jsx';

export default function ReconhecimentoFacial({ params }) {
  const { carregar } = useSessao(), { ir } = useRota();
  const { tipo, local } = params || {};
  const [estado, setEstado] = useState(''), [msg, setMsg] = useState(''), [tipoMsg, setTipoMsg] = useState('');
  const [etapa, setEtapa] = useState('procurando'), [tentativa, setTentativa] = useState(0);
  const [falha, setFalha] = useState(null);                     // { mensagem, voltarLocal, rostoDiferente }
  const cam = useCamera(), vivoRef = useRef(true);
  useTravarPagina();

  useEffect(() => { if (!local || !tipo) ir('verificacao-localizacao', { tipo }, { trocar: true }); }, []); // eslint-disable-line

  const concluir = async registro => {
    setEstado('sucesso'); setMsg('Rosto reconhecido!'); setTipoMsg('ok'); setEtapa('feito');
    await carregar(); await dormir(800);
    if (vivoRef.current) ir('ponto-registrado', { registro });
  };
  const tratarErro = e => {
    const d = e.dados || {};
    const curta = d.codigo === 'ROSTO' ? 'Rosto não reconhecido' : e.message;
    Facial.parar(); setEstado('falha'); setMsg(curta); setTipoMsg('falha');
    setFalha({ mensagem: e.message, voltarLocal: d.codigo === 'LOCAL' || /^Você está a /.test(e.message), rostoNaoConfere: d.codigo === 'ROSTO' });
  };

  useEffect(() => {
    if (!local || !tipo) return;
    vivoRef.current = true;
    let vivo = true;
    (async () => {
      setFalha(null); setEstado(''); setMsg(''); setTipoMsg(''); setEtapa('procurando');
      if (!(await cam.ligar()) || !vivo) return;                // 1) pede a câmera
      try {
        setMsg('Carregando…');                    // 2) moldura + virar a cabeça para os lados; o servidor compara o rosto e confere o local
        await Facial.carregar();
        if (!vivo) return;
        const d = await Facial.capturarComGiro(cam.videoRef.current, cam.molduraRef.current, (m, et) => {
          setMsg(m); setEtapa(et); setEstado(et === 'confirmando' ? 'analisando' : '');
        });
        if (!vivo || !d) return;
        Facial.parar(); setEstado(''); setMsg('Verificando…');
        const { registro } = await Api.post('/pontos', { lat: local.lat, lng: local.lng, precisao: local.precisao, descritor: d });
        if (vivo) await concluir(registro);
      } catch (e) { if (vivo) tratarErro(e); }
    })();
    return () => { vivo = false; vivoRef.current = false; Facial.parar(); };
  }, [tentativa]); // eslint-disable-line

  if (!local || !tipo) return null;
  return (
    <section className="tela tela-facial">
      <Cabecalho titulo="Reconhecimento facial" voltar={() => ir('inicio')} />
      <PainelCamera cam={cam} estado={estado} aoTentar={() => setTentativa(t => t + 1)} />
      <p id="status-facial" className={'instrucao status ' + tipoMsg} role="status" aria-live="polite">{msg}</p>
      <div className="area-acao">
        {!falha && <Etapas etapa={etapa} />}
        <Dicas />
        {falha && falha.rostoNaoConfere && <p className="ajuda centro">Tire os óculos e tente de novo. Se continuar, atualize seu rosto.</p>}
        {falha && (falha.voltarLocal
          ? <button className="botao botao-primario" type="button" onClick={() => ir('verificacao-localizacao', { tipo })}>Verificar localização de novo</button>
          : <button id="botao-acao" className="botao" type="button" onClick={() => setTentativa(t => t + 1)}>Tentar de novo</button>)}
      </div>
    </section>
  );
}

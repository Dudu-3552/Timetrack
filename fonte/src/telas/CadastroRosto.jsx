import { Api, dormir } from '../lib/api.js';
import { Rascunho } from '../lib/rascunho.js';
import { useSessao, useRota } from '../contexto.jsx';
import { CapturaRosto } from '../camera.jsx';

// Cadastro de funcionário, passo 2: só o rosto, numa tela só dele (sem formulário, sem teclado).
// A conta só é criada depois que o rosto é capturado e aceito pelo servidor.
export default function CadastroRosto() {
  const { entrar } = useSessao(), { ir } = useRota();
  const rascunho = Rascunho.ler();
  if (!rascunho || !rascunho.corpo) { setTimeout(() => ir('cadastro', {}, { trocar: true }), 0); return null; }   // página recarregada: os dados se perderam

  const enviar = async rostos => {
    await Api.post('/cadastro', { ...rascunho.corpo, rostos });
    Rascunho.limpar();
    await dormir(700);
    await entrar();
  };
  return (
    <CapturaRosto
      titulo="Cadastrar rosto"
      voltar={() => ir('cadastro', { voltando: true })}
      enviar={enviar}
      aoErro={<button type="button" className="botao botao-pequeno" onClick={() => ir('cadastro', { voltando: true })}>Corrigir dados</button>}
    />
  );
}

import { Api, dormir } from '../lib/api.js';
import { useSessao, useRota } from '../contexto.jsx';
import { CapturaRosto } from '../camera.jsx';

// "Cadastrar / atualizar meu rosto" (funcionário já logado). Mesma tela de captura do cadastro.
export default function CadastrarRosto() {
  const { carregar } = useSessao(), { ir } = useRota();
  const enviar = async rostos => {
    await Api.post('/rosto', { rostos });
    await carregar(); await dormir(700);
    ir('inicio');
  };
  return <CapturaRosto titulo="Cadastrar rosto" voltar={() => ir('inicio')} enviar={enviar} />;
}

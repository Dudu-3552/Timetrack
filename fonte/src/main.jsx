import { createRoot } from 'react-dom/client';
import { SessaoProvider, RotaProvider, AvisosProvider, TemaProvider, EventosProvider } from './contexto.jsx';
import { Facial } from './lib/facial.js';
import { Localizacao } from './lib/localizacao.js';
import App from './App.jsx';

// Carrega e "aquece" o reconhecimento facial nos bastidores: quando a câmera abrir, ele já está pronto
if (location.protocol !== 'file:') Facial.precarregar();
window.TimeTrack = { Facial, Localizacao };   // gancho para testes automatizados e depuração no console do navegador

createRoot(document.getElementById('raiz')).render(
  <TemaProvider>
    <AvisosProvider>
      <SessaoProvider>
        <EventosProvider>
          <RotaProvider>
            <App />
          </RotaProvider>
        </EventosProvider>
      </SessaoProvider>
    </AvisosProvider>
  </TemaProvider>
);

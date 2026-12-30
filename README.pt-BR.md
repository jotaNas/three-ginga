# three-ginga

Personagens que não atravessam uns aos outros, para [three.js](https://threejs.org).

![Dois pares de personagens se cruzando. Sem a three-ginga, um braço sai de dentro do outro corpo. Com ela, os corpos se tocam e param na pele.](docs/before-after.jpg)

Motores de física mantêm o personagem fora das paredes com uma cápsula em volta do corpo inteiro. Mas braços e pernas vêm de animações gravadas, e a animação não sabe quem está ao lado. Por isso a mão entra no peito do outro.

A three-ginga é uma camada fina que roda depois das animações e antes de desenhar:

- **Contato.** Tronco, braços e pernas de personagens diferentes param na superfície um do outro. Cotovelos e joelhos dobram para abrir espaço.
- **Inércia.** Trocar de animação nunca faz um osso dar um tranco. Movimento suave passa sem atraso.
- **Alcance.** Leva a mão ou o pé a um ponto do cenário, como uma bola ou uma maçaneta.
- **Mãos.** Aperto de mão, toca aqui, ajudar alguém a levantar, carinho no cachorro: a palma vira, encosta na pele e fica.
- **Movimentos de um GIF.** Lê como uma pessoa se mexe num GIF ou vídeo e repete em qualquer personagem.

Só depende do three.js.

## Veja no navegador

- **[Salsa](https://jotanas.github.io/three-ginga/demo/salsa.html):** duas pessoas dançando, com e sem contato, lado a lado
- **[Mãos](https://jotanas.github.io/three-ginga/demo/hands.html):** aperto de mão, dedos entrelaçados, braços cruzados, ajudar a levantar
- **[Multidão](https://jotanas.github.io/three-ginga/demo/):** doze pessoas em faixas apertadas; ligue e desligue o contato

![Aperto de mão, toca aqui, braços cruzados, mãos dadas com os dedos entrelaçados, ajudar a levantar e fazer carinho, cada um com um close das mãos.](docs/hands.jpg)

[Read in English](README.md)

![A mesma salsa duas vezes. À esquerda, sem a three-ginga, a mão em vermelho está dentro do corpo do par. À direita, com ela, a mão fica apoiada nas costas.](docs/salsa.gif)

*Duas pessoas dançando salsa, gravadas juntas e repetidas em dois manequins, em meia velocidade. Em vermelho, o que está dentro do outro corpo. Em 19 segundos, os quadros com um braço mais de 3 cm dentro do tronco ou da cabeça do par caem de 14,2% para 0,2%. Dança: CMU Graphics Lab Motion Capture Database, mocap.cs.cmu.edu.*

![À esquerda, um GIF de um soldado correndo. À direita, outro personagem fazendo a mesma corrida, lida desse GIF.](docs/gif-to-move.gif)

*À esquerda, o GIF. À direita, outro personagem repetindo o que foi lido, sem ajuste à mão.*

## Como usar

```sh
npm install three-ginga three
```

```js
import { Ginga } from 'three-ginga';

const ginga = new Ginga();
const ana = ginga.add(modeloDaAna.scene); // qualquer humanoide com esqueleto, já na cena
const leo = ginga.add(modeloDoLeo.scene);

function quadro(dt) {
  mixerDaAna.update(dt);
  mixerDoLeo.update(dt);
  ana.reach('rightHand', bola.position, 0.8); // opcional
  ginga.update(dt);                           // por último, antes de desenhar
  renderer.render(scene, camera);
}
```

Os ossos são achados pelo nome em esqueletos do Mixamo, Ready Player Me, Unreal, VRM e Rigify. Com nomes desconhecidos, são achados pelo formato do esqueleto, se o personagem estiver em pé. Se ainda faltar algum, a mensagem de erro diz qual e você aponta: `ginga.add(modelo, { bones: { leftLowerArm: 'Osso_017' } })`.

Todas as opções, as medições e os limites estão no [README em inglês](README.md).

## Movimentos de um GIF

```sh
pip install pillow "mediapipe==0.10.21"   # Python 3.9 a 3.12
python skills/three-ginga/scripts/gif_to_move.py chute.gif
```

Sai um `chute.move.json`, que você toca com `body.play(movimento)`, e uma folha com todos os quadros, o tempo de cada um e o esqueleto encontrado. O movimento é uma lista de direções no tempo, então serve para qualquer esqueleto e dá para corrigir à mão.

**É um rascunho, não captura de movimento.** Em GIFs com resposta conhecida, braços e pernas ficaram em média 20° fora. Em filmagem real só foi conferido a olho, num vídeo de celular de 6 segundos com uma pessoa dançando: achou a pessoa nos 181 quadros, até com as pernas cruzadas. Saltos ainda não foram conferidos em filmagem real. Mãos, cabeça e pés não são lidos. Use referências que você tem direito de usar.

## Mão com mão

```js
const aperto = ginga.shake(ana, leo);                                       // aperto de mão completo
const cruzados = ginga.crossArms(ana);                                      // braços cruzados, sem animar nada
const juntas = ginga.hold(ana, 'rightHand', leo, 'rightHand', { grip: 0.6 }); // palma com palma
ginga.hold(ana, 'leftHand', leo, 'rightHand', { lace: true });              // dedos entrelaçados
juntas.release();                                                          // para soltar
ginga.touch(leo, 'rightHand', cabecaDoCachorro, { radius: 0.1 });           // carinho
```

A palma também pousa em outras coisas, e o pé fica plantado:

```js
ginga.touch(ana, 'rightHand', 'leftUpperArm', { along: 0.7, grip: 0.7 }); // segurando o outro braço
ginga.touch(ana, 'leftHand', 'body', { clothes: camisa });               // mão na cintura, por cima da camisa
ginga.touch(leo, 'leftHand', 'ground');                                  // palma deitada no chão
ginga.plant(leo, 'rightFoot', { at, normal, toes });                     // sola no poste, sem escorregar
```

Com `ground` ligado, nenhuma mão passa para baixo do chão.

No `hold`, as palmas viram uma para a outra, se encontram onde os dois braços alcançam, e cada dedo fecha até encostar. Se os braços não alcançam, solta sozinho e volta quando der. Na salsa da demonstração, com `near: 0.12`, as mãos dadas ficam encostadas em todos os quadros medidos, e um dedo entra mais de 6 mm na outra mão em 11% deles. Veja a [demonstração das mãos](https://jotanas.github.io/three-ginga/demo/hands.html).

## O braço contra o próprio corpo

Ligado por padrão (`self: true`). O contorno do corpo é medido na pele do próprio personagem, o braço leva dez partículas, e a que entra é levada até a superfície. Uma mão animada atravessando a barriga dá a volta. Encostar pode: braços cruzados e mão na cintura continuam iguais. Para medir: `body.selfOverlap()`.

## O pé e a bola

`ginga.addBall(bola, raio)` mantém pé e canela fora da bola. A perna cede e a bola não muda de lugar.

## React Three Fiber

```jsx
import { useGinga } from 'three-ginga/react';
const ginga = new Ginga({ ground: 0 });   // um só, fora dos componentes
const body = useGinga(ginga, group);      // no personagem, depois do useAnimations
```

Não chame `ginga.update()` por conta própria: se um personagem carrega depois, a animação dele passa por cima da correção.

## Braço rápido sem defeito

Soco e espadada da própria animação passam sem perder força. O que é segurado é o pulo de uma animação para outra.

Se as poses são feitas por código, use `new Ginga({ strikes: 'asked' })` e diga quais membros estão batendo:

```js
// faltam `time` segundos para o toque; depois dele, o número fica negativo
ana.strike('rightFoot', { at: bola, radius: 0.11, time, direction: mira, part: 'inside' });
```

O pé encosta na bola na hora certa, sem entrar nela, e segue o movimento.

Cada junta do braço tem um teto de giro (`SPEED_LIMITS`). Antes, uma troca brusca de pose girava o braço a mais de 100 rad/s por um quadro.

## O que ela não faz

- **Não planeja caminho.** Se o jogo mandar dois personagens para o mesmo ponto, eles vão se sobrepor. Mantenha os centros a uns 40 cm.
- **Não é motor de física.** Para paredes, objetos e quedas, use o [Rapier](https://rapier.rs). Os dois funcionam bem juntos.
- **Não mede** roupa larga, cabelo comprido nem objetos na mão.

## Licença

[MIT](LICENSE)

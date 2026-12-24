import { App } from './App';
import { CatBombApp } from './catbomb/App';
import { backToSakkha, useGame } from './gameMode';

/** يبدّل بين صكّها و«لي فجّرها». App.tsx نفسه لا يعرف شيئاً عن اللعبة الثانية. */
export function Root() {
  const game = useGame();
  return game === 'catbomb' ? <CatBombApp onExit={backToSakkha} /> : <App />;
}

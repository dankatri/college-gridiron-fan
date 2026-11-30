import { gamesResource } from '@/lib/games-data';
import { useResource } from './use-resource';

export function useGames(enabled = true) {
  return useResource(gamesResource, enabled);
}

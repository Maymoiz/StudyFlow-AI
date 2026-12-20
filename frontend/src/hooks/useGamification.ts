import { useContext } from "react";
import { GamificationContext } from "../context/GamificationContext";

export { XP_REWARDS, ALL_ACHIEVEMENTS } from "../context/GamificationContext";
export type {
  Achievement,
  GameStats,
  LeaderboardEntry,
} from "../context/GamificationContext";

export function useGamification() {
  const ctx = useContext(GamificationContext);
  if (!ctx) {
    throw new Error("useGamification must be used inside GamificationProvider");
  }
  return ctx;
}
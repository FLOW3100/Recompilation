import { mountGame } from "./game.js";

runOnStartup(runtime => {
    runtime.addEventListener("beforeprojectstart", () => {
        runtime.timeScale = 0;
        mountGame();
    });
});

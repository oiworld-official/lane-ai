/* LANE AI — Local Dream connector patch
   Load this file after the existing inline script in index.html:
   <script src="./lane-ai-local-dream.js"></script>
*/
(() => {
  const $ = (id) => document.getElementById(id);
  const bridge = $("bridgeUrl");
  const status = $("bridgeStatus");
  if (!bridge || !$("generate")) return;

  bridge.value = localStorage.getItem("laneBridgeUrl") || "http://127.0.0.1:8081";

  $("saveBridge").addEventListener("click", () => {
    const url = bridge.value.trim().replace(/\/+$/, "");
    localStorage.setItem("laneBridgeUrl", url);
    bridge.value = url;
    status.textContent = url ? `Адрес сохранён: ${url}` : "Адрес очищен.";
  });

  $("testBridge").addEventListener("click", async () => {
    const url = bridge.value.trim().replace(/\/+$/, "");
    if (!url) {
      status.textContent = "Укажи http://127.0.0.1:8081";
      return;
    }
    status.textContent = "Проверяю Local Dream через POST /tokenize…";
    try {
      const response = await fetch(url + "/tokenize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "test prompt" })
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      status.textContent = `Подключение успешно! Local Dream отвечает. Лимит промпта: ${data.max_length} токенов.`;
    } catch (error) {
      status.textContent = "Нет соединения: " + error.message +
        ". Убедись, что Local Dream открыт и модель загружена. Если это Failed to fetch, браузер блокирует запрос к localhost (CORS/доступ к локальной сети).";
    }
  });

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.onerror = () => reject(new Error("Не удалось прочитать изображение."));
      reader.readAsDataURL(file);
    });
  }

  function rgbToPng(base64, width, height, channels) {
    if (channels !== 3) throw new Error("Ожидалось RGB-изображение, каналов: " + channels);
    const binary = atob(base64);
    if (binary.length !== width * height * 3) {
      throw new Error("Размер изображения в ответе сервера некорректен.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const image = context.createImageData(width, height);
    for (let i = 0, j = 0; i < binary.length; i += 3, j += 4) {
      image.data[j] = binary.charCodeAt(i);
      image.data[j + 1] = binary.charCodeAt(i + 1);
      image.data[j + 2] = binary.charCodeAt(i + 2);
      image.data[j + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return canvas.toDataURL("image/png");
  }

  $("generate").addEventListener("click", async () => {
    const prompt = $("prompt").value.trim();
    const notice = $("notice");
    const button = $("generate");

    if (!prompt) {
      notice.textContent = "Сначала напиши описание изображения.";
      return;
    }
    const activeMode = document.querySelector(".tab.active")?.dataset.mode || "photo";
    if (["video", "animate"].includes(activeMode)) {
      notice.textContent = "Видеогенерация пока не поддерживается Local Dream. Этот движок создаёт изображения.";
      return;
    }
    if ($("adultToggle").checked &&
        (!$("ageCheck").checked || !$("fictionCheck").checked)) {
      notice.textContent = "Для режима 18+ подтверди совершеннолетие и использование только вымышленных взрослых персонажей.";
      $("adultBox").classList.add("show");
      return;
    }

    const url = (localStorage.getItem("laneBridgeUrl") || "http://127.0.0.1:8081").replace(/\/+$/, "");
    let width = 256, height = 256;
    const ratio = $("ratio").value;
    if (ratio.startsWith("9:16")) height = 456;
    else if (ratio.startsWith("16:9")) width = 456;
    else if (ratio.startsWith("4:5")) height = 320;

    const payload = {
      prompt,
      negative_prompt: "low quality, blurry, deformed, extra fingers, watermark, text",
      steps: 20,
      cfg: 7.0,
      width,
      height,
      scheduler: "dpm"
    };

    const file = $("reference").files[0];
    if (file) {
      try {
        payload.image = await fileToBase64(file);
        payload.denoise_strength = 0.6;
      } catch (error) {
        notice.textContent = error.message;
        return;
      }
    }

    button.disabled = true;
    button.textContent = "✦ Генерирую…";
    notice.textContent = "Подключаюсь к Local Dream. Не закрывай приложение…";

    try {
      const response = await fetch(url + "/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "text/event-stream"
        },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        throw new Error("HTTP " + response.status + ": " + (await response.text()).slice(0, 180));
      }
      if (!response.body) throw new Error("Браузер не поддерживает потоковый ответ.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let result = null;

      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() || "";

        for (const event of events) {
          const line = event.split(/\r?\n/).find((item) => item.startsWith("data:"));
          if (!line) continue;
          let data;
          try { data = JSON.parse(line.slice(5).trim()); } catch (_) { continue; }

          if (data.type === "progress") {
            notice.textContent = `Генерация: шаг ${data.step} из ${data.total_steps}…`;
          } else if (data.type === "error") {
            throw new Error(data.message || "Ошибка Local Dream.");
          } else if (data.type === "complete") {
            result = data;
          }
        }
      }

      if (!result || !result.image) throw new Error("Сервер не вернул итоговое изображение.");
      const png = rgbToPng(result.image, result.width, result.height, result.channels);
      const preview = $("preview");
      preview.innerHTML = "";
      const image = document.createElement("img");
      image.src = png;
      image.alt = "Результат генерации LANE AI";
      image.className = "editor-preview";
      preview.appendChild(image);

      const download = document.createElement("a");
      download.href = png;
      download.download = `lane-ai-${result.seed || "result"}.png`;
      download.textContent = "Скачать PNG";
      download.className = "secondary";
      download.style.display = "inline-block";
      download.style.marginTop = "12px";
      preview.appendChild(download);

      notice.textContent = `Готово! Seed: ${result.seed ?? "—"} · ${result.generation_time_ms ? Math.round(result.generation_time_ms / 1000) + " сек." : "изображение создано"}`;
    } catch (error) {
      notice.textContent = "Генерация не удалась: " + error.message +
        ". Проверь, что Local Dream открыт и модель Anything V5.0 загружена. При Failed to fetch пришли скриншот — браузер может блокировать localhost.";
    } finally {
      button.disabled = false;
      button.textContent = "✦ Подготовить генерацию";
    }
  });
})();

const state = {
  apiKey: "",
  model: "gpt-image-2-image-to-image",
  resolution: "1k",
  aspectRatio: "auto",
  references: [],
  latestResultUrl: "",
  selectionData: null,
};

let uxpStorage = null;
let photoshop = null;

function getEl(id) { return document.getElementById(id); }

function setStatus(message) {
  const el = getEl("statusText");
  if (el) el.textContent = message;
}

function showSettings(visible) {
  const panel = getEl("settingsPanel");
  if (panel) panel.classList.toggle("visible", visible);
}

function setUIBusy(isBusy) {
  const ids = [
    "generateBtn",
    "pickImagesBtn",
    "openSettingsBtn",
    "saveApiBtn",
    "deleteApiBtn",
    "backBtn",
    "modelPicker",
    "aspectRatioPicker",
    "resolutionGroup",
  ];
  ids.forEach((id) => {
    const el = getEl(id);
    if (el) el.disabled = isBusy;
  });
}

function getPickerValue(picker, fallback) {
  if (!picker) return fallback;
  if (picker.value) return picker.value;
  return fallback;
}

function modelUsesResolution(model) {
  return true;
}

function renderResolutionGuide() {
  const usesRes = modelUsesResolution(state.model);
  const grp = getEl("resolutionGroup");
  if (grp) grp.disabled = !usesRes;
  const hint = getEl("resolutionHint");
  if (hint) hint.textContent = usesRes ? "1K/2K/4K habilitado." : "Modelo no usa resolucion manual.";
}

function updateSelectionIndicator() {
  const label = getEl("selectionLabel");
  const info = getEl("selectionInfo");
  if (label) label.classList.toggle("selection-active", !!state.selectionData);
  if (info) info.textContent = state.selectionData ? `${state.selectionData.width}x${state.selectionData.height}px` : "No hay selección";
}

function addReferenceFile({ name, dataUrl }) {
  if (state.references.length >= 3) return;
  state.references.push({
    id: `${name}-${Date.now()}-${Math.random()}`,
    name,
    preview: dataUrl,
    base64: dataUrl,
  });
  renderReferences();
}

function renderReferences() {
  const grid = getEl("thumbnails");
  if (!grid) return;
  grid.innerHTML = "";
  const count = getEl("referenceCount");
  if (count) count.textContent = `${state.references.length}/3`;
  state.references.forEach((item) => {
    const thumb = document.createElement("div");
    thumb.className = "thumb-item";
    const image = document.createElement("img");
    image.src = item.preview;
    const removeBtn = document.createElement("button");
    removeBtn.className = "thumb-remove";
    removeBtn.textContent = "-";
    removeBtn.onclick = (e) => {
      e.stopPropagation();
      state.references = state.references.filter((ref) => ref.id !== item.id);
      renderReferences();
    };
    thumb.appendChild(image);
    thumb.appendChild(removeBtn);
    grid.appendChild(thumb);
  });
}

async function checkCredits() {
  if (!state.apiKey) return;
  try {
    const response = await fetch("https://api.kie.ai/api/v1/chat/credit", {
      headers: { Authorization: `Bearer ${state.apiKey}` },
    });
    const payload = await response.json();
    if (payload.code === 200) {
      const el = getEl("creditsValue");
      if (el) el.textContent = `Creditos: ${payload.data}`;
    }
  } catch (e) {
    console.error("Error checking credits:", e);
  }
}

async function createGenerationTask(prompt) {
  const uploadedUrls = [];
  setStatus("Subiendo referencias...");
  const refsForUpload = [...state.references];
  if (state.selectionData?.base64) {
    refsForUpload.unshift({
      name: `selection-${Date.now()}.jpg`,
      base64: state.selectionData.base64,
    });
  }
  const limitedRefs = refsForUpload.slice(0, 3);
  
  for (const ref of limitedRefs) {
    try {
      const res = await fetch("https://kieai.redpandaai.co/api/file-base64-upload", {
        method: "POST",
        headers: { 
          Authorization: `Bearer ${state.apiKey}`, 
          "Content-Type": "application/json" 
        },
        body: JSON.stringify({ 
          base64Data: ref.base64, 
          uploadPath: "uxp", 
          fileName: ref.name 
        }),
      });
      const data = await res.json();
      if (data.code === 200) {
        uploadedUrls.push(data.data.fileUrl || data.data.downloadUrl);
      } else {
        throw new Error(`Upload failed: ${data.msg}`);
      }
    } catch (err) {
      console.error("Upload error:", err);
      throw new Error(`No se pudo subir referencia: ${err.message}`);
    }
  }

  const enhancedPrompt = `${prompt}\n\nImportant:\nkeep borders completely unchanged.\nGenerate only inside selected area.\nPreserve alignment.\nDo not create external margins.`;

  const modelConfig = {
    "gpt-image-2-image-to-image": {
      mapInput: ({ prompt, aspectRatio, resolutionLabel, referenceUrls }) => ({
        prompt,
        input_urls: referenceUrls,
        aspect_ratio: aspectRatio,
        resolution: resolutionLabel,
      }),
    },
    "nano-banana-pro": {
      mapInput: ({ prompt, aspectRatio, resolutionLabel, referenceUrls }) => ({
        prompt,
        image_input: referenceUrls,
        aspect_ratio: aspectRatio,
        resolution: resolutionLabel,
        output_format: "png",
      }),
    },
    "nano-banana-2": {
      mapInput: ({ prompt, aspectRatio, resolutionLabel, referenceUrls }) => ({
        prompt,
        image_input: referenceUrls,
        aspect_ratio: aspectRatio,
        resolution: resolutionLabel,
        output_format: "png",
      }),
    },
    "seedream/4.5-edit": {
      mapInput: ({ prompt, aspectRatio, resolutionLabel, referenceUrls }) => ({
        prompt,
        image_urls: referenceUrls,
        aspect_ratio: aspectRatio,
        resolution: resolutionLabel,
        quality: "basic",
        nsfw_checker: true,
      }),
    },
    "flux-2/flex-image-to-image": {
      mapInput: ({ prompt, aspectRatio, resolutionLabel, referenceUrls }) => ({
        prompt,
        input_urls: referenceUrls,
        aspect_ratio: aspectRatio,
        resolution: resolutionLabel,
        nsfw_checker: false,
      }),
    },
  };

  const modelConfigObj = modelConfig[state.model];
  const payload = {
    model: state.model,
    input: modelConfigObj.mapInput({
      prompt: enhancedPrompt,
      aspectRatio: state.aspectRatio,
      resolutionLabel: state.resolution.toUpperCase(),
      referenceUrls: uploadedUrls,
    }),
  };

  console.log("Creating task with payload:", JSON.stringify(payload, null, 2));

  const response = await fetch("https://api.kie.ai/api/v1/jobs/createTask", {
    method: "POST",
    headers: { 
      Authorization: `Bearer ${state.apiKey}`, 
      "Content-Type": "application/json" 
    },
    body: JSON.stringify(payload),
  });

  const resData = await response.json();
  
  if (resData.code !== 200) {
    throw new Error(`Task creation failed: ${resData.msg}`);
  }

  console.log("Task created:", resData.data.taskId);
  return resData.data.taskId;
}

async function pollTask(taskId) {
  setStatus("Esperando generación...");
  
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${taskId}`, {
        headers: { Authorization: `Bearer ${state.apiKey}` },
      });
      
      const data = await res.json();
      if (data.code !== 200 && data.code !== 505) {
        throw new Error(data.msg || "Respuesta invalida al consultar tarea");
      }

      const taskData = data.data || {};
      const s = String(taskData.state || "").toLowerCase();
      
      console.log(`Poll ${i+1}: state = ${s}`);
      
      if (s === "success") {
        try {
          let resultObj = {};
          if (typeof taskData.resultJson === "string") {
            resultObj = JSON.parse(taskData.resultJson);
          } else if (typeof taskData.resultJson === "object" && taskData.resultJson !== null) {
            resultObj = taskData.resultJson;
          }

          const url =
            resultObj.resultUrls?.[0] ||
            resultObj.result_urls?.[0] ||
            resultObj.images?.[0]?.url ||
            resultObj.image_url ||
            "";
          
          if (!url) {
            throw new Error("No URL found in result");
          }
          
          console.log("Task completed, URL:", url);
          return url;
        } catch (parseErr) {
          console.error("Error parsing resultJson:", parseErr, data.data);
          throw new Error("Error al procesar resultado");
        }
      }
      
      if (s.includes("fail") || s.includes("error")) {
        const errorMsg = taskData.failMsg || "La generación falló";
        console.error("Task failed:", errorMsg);
        throw new Error(errorMsg);
      }
      
      // Update status with progress
      setStatus(`Esperando... (${Math.round((i/60)*100)}%)`);
      await new Promise(r => setTimeout(r, 2000));
    } catch (fetchErr) {
      console.error("Poll error:", fetchErr);
      throw new Error(`Error al consultar tarea: ${fetchErr.message}`);
    }
  }
  
  throw new Error("Tiempo de espera agotado (60 intentos)");
}

async function captureSelectionAsReference(options = {}) {
  const { useModal = true } = options;
  if (!photoshop?.imaging) return null;

  const captureAction = async () => {
    const selection = await photoshop.imaging.getSelection({});
    if (!selection?.sourceBounds) return null;

    const bounds = selection.sourceBounds;
    const width = Math.max(0, Math.round(bounds.right - bounds.left));
    const height = Math.max(0, Math.round(bounds.bottom - bounds.top));
    if (width === 0 || height === 0) return null;

    const pixels = await photoshop.imaging.getPixels({
      sourceBounds: bounds,
      colorSpace: "RGB",
      componentSize: 8,
      applyAlpha: true,
    });

    if (!pixels?.imageData) return null;

    let imageDataForEncoding = pixels.imageData;

    // encodeImageData as JPEG fails if the image has alpha. Convert RGBA to RGB first.
    if (imageDataForEncoding.hasAlpha || imageDataForEncoding.components === 4) {
      const rgbaData = await imageDataForEncoding.getData({ chunky: true });
      const rgbData = new Uint8Array((rgbaData.length / 4) * 3);
      for (let i = 0, j = 0; i < rgbaData.length; i += 4, j += 3) {
        rgbData[j] = rgbaData[i];
        rgbData[j + 1] = rgbaData[i + 1];
        rgbData[j + 2] = rgbaData[i + 2];
      }

      imageDataForEncoding = await photoshop.imaging.createImageDataFromBuffer(rgbData, {
        width,
        height,
        components: 3,
        chunky: true,
        colorSpace: "RGB",
        colorProfile: imageDataForEncoding.colorProfile || "sRGB IEC61966-2.1",
      });
    }

    const encoded = await photoshop.imaging.encodeImageData({
      imageData: imageDataForEncoding,
      base64: true,
    });

    if (typeof imageDataForEncoding.dispose === "function") {
      imageDataForEncoding.dispose();
    }
    if (imageDataForEncoding !== pixels.imageData && typeof pixels.imageData.dispose === "function") {
      pixels.imageData.dispose();
    }

    return {
      left: Math.round(bounds.left),
      top: Math.round(bounds.top),
      right: Math.round(bounds.right),
      bottom: Math.round(bounds.bottom),
      width,
      height,
      base64: `data:image/jpeg;base64,${encoded}`,
    };
  };

  try {
    const result = useModal
      ? await photoshop.core.executeAsModal(captureAction, {
          commandName: "Capturar selección",
        })
      : await captureAction();

    state.selectionData = result;
    updateSelectionIndicator();
    return result;
  } catch (err) {
    console.log("No selection detected or imaging unavailable", err);
    state.selectionData = null;
    updateSelectionIndicator();
    return null;
  }
}

async function placeImageIntoPhotoshop(url, options = {}) {
  const { useModal = true } = options;
  setStatus("Insertando imagen en Photoshop...");
  
  try {
    if (!photoshop) {
      photoshop = require("photoshop");
    }
    
    const uxp = require("uxp");
    const response = await fetch(url);
    
    if (!response.ok) {
      throw new Error(`Failed to download image: ${response.status}`);
    }
    
    const buffer = await response.arrayBuffer();
    console.log("Image downloaded, size:", buffer.byteLength);
    
    const folder = await uxp.storage.localFileSystem.getTemporaryFolder();
    const fileName = `kie-generated-${Date.now()}.png`;
    const file = await folder.createFile(fileName, { overwrite: true });
    
    await file.write(buffer, { format: uxp.storage.formats.binary });
    console.log("Image saved to temp file:", fileName);
    
    const token = uxp.storage.localFileSystem.createSessionToken(file);
    console.log("Created session token");
    
    const insertAction = async () => {
        try {
          const app = photoshop.app;
          const constants = photoshop.constants;
          const action = photoshop.action;

          const targetDoc = app.activeDocument;
          if (!targetDoc) {
            throw new Error("No hay documento activo en Photoshop");
          }

          const activeLayer = targetDoc.activeLayers?.[0];
          if (!activeLayer) {
            throw new Error("No hay capa activa para insertar la imagen");
          }

          const selection = state.selectionData;
          if (
            !selection ||
            typeof selection.left !== "number" ||
            typeof selection.top !== "number" ||
            typeof selection.width !== "number" ||
            typeof selection.height !== "number"
          ) {
            throw new Error("No hay selección válida para insertar en modo inpainting");
          }

          const toPx = (v) => {
            if (typeof v === "number") return v;
            if (v && typeof v.value === "number") return v.value;
            if (v && typeof v._value === "number") return v._value;
            return Number(v) || 0;
          };

          // 6) deselect before insert to avoid clipping from active selection
          await targetDoc.selection.deselect();

          // 3) placeEvent
          await action.batchPlay([
            {
              _obj: "placeEvent",
              null: {
                _path: token,
                _kind: "local",
              },
            },
          ], { synchronousExecution: true });

          // obtain newly placed layer
          const placedLayer = targetDoc.activeLayers?.[0];
          if (!placedLayer) {
            throw new Error("No se encontró la capa insertada");
          }

          // scale
          const pb1 = placedLayer.bounds;
          const placedW1 = Math.max(1, toPx(pb1.right) - toPx(pb1.left));
          const placedH1 = Math.max(1, toPx(pb1.bottom) - toPx(pb1.top));
          const sx = (selection.width / placedW1) * 100;
          const sy = (selection.height / placedH1) * 100;
          await placedLayer.scale(sx, sy);

          // move
          const pb2 = placedLayer.bounds;
          const dx = selection.left - toPx(pb2.left);
          const dy = selection.top - toPx(pb2.top);
          await placedLayer.translate(dx, dy);

          // rasterize
          if (constants?.RasterizeType?.ENTIRELAYER) {
            await placedLayer.rasterize(constants.RasterizeType.ENTIRELAYER);
          } else {
            await placedLayer.rasterize();
          }

          // 4) invisible border blending with overlap + 2.5 feather
          // Dynamic overlap between 1px and 2px to reduce seams without over-softening.
          const minSide = Math.min(selection.width, selection.height);
          const overlapPx = minSide < 280 ? 1 : 2;
          const leftWithOverlap = Math.max(0, selection.left - overlapPx);
          const topWithOverlap = Math.max(0, selection.top - overlapPx);
          const rightWithOverlap = selection.right + overlapPx;
          const bottomWithOverlap = selection.bottom + overlapPx;

          await targetDoc.selection.selectRectangle({
            left: leftWithOverlap,
            top: topWithOverlap,
            right: rightWithOverlap,
            bottom: bottomWithOverlap,
          });

          await action.batchPlay([
            {
              _obj: "feather",
              radius: {
                _unit: "pixelsUnit",
                _value: 2.5,
              },
            },
          ], { synchronousExecution: true });

          await action.batchPlay([
            {
              _obj: "make",
              _new: {
                _class: "channel",
              },
              at: {
                _ref: "channel",
                _enum: "channel",
                _value: "mask",
              },
              using: {
                _enum: "userMaskEnabled",
                _value: "revealSelection",
              },
            },
          ], { synchronousExecution: true });

          // 5) keep target active layer flow: merge placed into selected target layer when possible
          try {
            if (activeLayer?.id && placedLayer?.id && activeLayer.id !== placedLayer.id && typeof placedLayer.merge === "function") {
              await placedLayer.merge();
            }
          } catch (mergeErr) {
            console.log("Merge skipped:", mergeErr);
          }

          await targetDoc.selection.deselect();
          console.log("Image inserted and aligned to selection bounds");
        } catch (psErr) {
          console.error("Photoshop error:", psErr);
          const msg = psErr?.message || String(psErr);
          throw new Error(`Error al insertar imagen: ${msg}`);
        }
    };

    if (useModal) {
      await photoshop.core.executeAsModal(insertAction, {
        commandName: "Insert KIE GPT Image",
        modalOptions: {
          title: "Insertando imagen...",
          cancelLabel: "Cancelar",
        },
      });
    } else {
      await insertAction();
    }
    
    setStatus("Imagen insertada correctamente");
  } catch (e) {
    console.error("Place image error:", e);
    const msg = e?.message || String(e);
    throw new Error(`No se pudo insertar la imagen: ${msg}`);
  }
}

async function generateImage() {
  if (!state.apiKey) { 
    setStatus("Primero guarda tu API key");
    showSettings(true); 
    return; 
  }
  
  const prompt = getEl("promptInput")?.value?.trim();
  if (!prompt) { 
    setStatus("Escribe un prompt"); 
    return; 
  }
  
  setUIBusy(true);
  const btn = getEl("generateBtn");
  if (btn) btn.textContent = "Generando...";
  
  try {
    setStatus("Iniciando generación...");

    const runGenerationFlow = async () => {
      await captureSelectionAsReference({ useModal: false });

      const taskId = await createGenerationTask(prompt);
      setStatus(`Tarea creada: ${taskId}. Esperando...`);

      const url = await pollTask(taskId);
      setStatus("Imagen generada. Descargando...");

      const preview = getEl("resultPreview");
      if (preview) {
        preview.src = url;
        preview.classList.remove("hidden");
      }

      await placeImageIntoPhotoshop(url, { useModal: false });
      state.latestResultUrl = url;
    };

    if (photoshop?.core?.executeAsModal) {
      await photoshop.core.executeAsModal(runGenerationFlow, {
        commandName: "Generando imagen con KIE",
        modalOptions: {
          title: "Generando imagen...",
          cancelLabel: "Cancelar",
        },
      });
    } else {
      await runGenerationFlow();
    }

    setStatus("¡Listo! Imagen insertada");
    await checkCredits();
  } catch (e) {
    console.error("Generation error:", e);
    setStatus(`Error: ${e.message}`);
    alert(`Error: ${e.message}`);
  } finally {
    if (btn) btn.textContent = "Generar";
    setUIBusy(false);
  }
}

async function pickImagesFromUxp() {
  if (!uxpStorage) {
    setStatus("No se pudo abrir selector de imágenes");
    return;
  }
  
  try {
    const entries = await uxpStorage.localFileSystem.getFileForOpening({ 
      allowMultiple: true, 
      types: ["jpg", "png", "webp"] 
    });
    
    const files = Array.isArray(entries) ? entries : entries ? [entries] : [];
    
    for (const file of files) {
      const buffer = await file.read({ format: uxpStorage.formats.binary });
      const base64 = `data:image/png;base64,${bufferToString(buffer)}`;
      addReferenceFile({ name: file.name, dataUrl: base64 });
    }
  } catch (e) {
    console.error("Pick images error:", e);
    setStatus("Error al cargar imágenes");
  }
}

function bufferToString(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function bindEvents() {
  const openSettingsBtn = getEl("openSettingsBtn");
  const backBtn = getEl("backBtn");
  const saveApiBtn = getEl("saveApiBtn");
  const deleteApiBtn = getEl("deleteApiBtn");
  const reloadPluginBtn = getEl("reloadPluginBtn");
  const pickImagesBtn = getEl("pickImagesBtn");
  const referenceInput = getEl("referenceInput");
  const modelPicker = getEl("modelPicker");
  const aspectRatioPicker = getEl("aspectRatioPicker");
  const resolutionGroup = getEl("resolutionGroup");
  const generateBtn = getEl("generateBtn");

  if (openSettingsBtn) openSettingsBtn.addEventListener("click", () => showSettings(true));
  if (backBtn) backBtn.addEventListener("click", () => showSettings(false));
  if (saveApiBtn) saveApiBtn.addEventListener("click", () => {
    state.apiKey = getEl("apiKeyInput")?.value?.trim() || "";
    localStorage.setItem("kie_api_key", state.apiKey);
    showSettings(false);
    checkCredits();
  });
  if (deleteApiBtn) deleteApiBtn.addEventListener("click", () => {
    state.apiKey = "";
    if (getEl("apiKeyInput")) getEl("apiKeyInput").value = "";
    localStorage.removeItem("kie_api_key");
    if (getEl("creditsValue")) getEl("creditsValue").textContent = "Creditos: --";
  });
  if (reloadPluginBtn) reloadPluginBtn.addEventListener("click", () => window.location.reload());
  if (pickImagesBtn) pickImagesBtn.addEventListener("click", () => uxpStorage ? pickImagesFromUxp() : referenceInput?.click());
  if (referenceInput) referenceInput.addEventListener("change", async (e) => {
    const files = Array.from(e.target.files || []);
    for (const f of files) {
      const b64 = await readAsDataUrl(f);
      addReferenceFile({ name: f.name, dataUrl: b64 });
    }
  });
  if (modelPicker) modelPicker.addEventListener("change", (e) => {
    state.model = getPickerValue(modelPicker, "gpt-image-2-image-to-image");
    renderResolutionGuide();
  });
  if (aspectRatioPicker) aspectRatioPicker.addEventListener("change", (e) => {
    state.aspectRatio = getPickerValue(aspectRatioPicker, "auto");
    renderResolutionGuide();
  });
  if (resolutionGroup) resolutionGroup.addEventListener("change", (e) => {
    state.resolution = e.target.value || "1k";
    renderResolutionGuide();
  });
  if (generateBtn) generateBtn.addEventListener("click", generateImage);
}

document.addEventListener("DOMContentLoaded", () => {
  try { 
    uxpStorage = require("uxp").storage; 
    photoshop = require("photoshop");
    console.log("UXP and Photoshop loaded successfully");
  } catch (e) {
    console.error("Failed to load UXP/Photoshop:", e);
  }
  
  state.apiKey = localStorage.getItem("kie_api_key") || "";
  if (getEl("apiKeyInput")) getEl("apiKeyInput").value = state.apiKey;
  
  // Theme toggle
  const themeToggle = getEl("themeToggle");
  const savedTheme = localStorage.getItem("kie-theme") || "dark";
  if (savedTheme === "light") {
    document.body.classList.add("light-theme");
  }
  
  if (themeToggle) {
    themeToggle.addEventListener("click", () => {
      document.body.classList.toggle("light-theme");
      const isLight = document.body.classList.contains("light-theme");
      localStorage.setItem("kie-theme", isLight ? "light" : "dark");
    });
  }
  
  bindEvents();
  if (state.apiKey) { showSettings(false); checkCredits(); } else { showSettings(true); }
  renderResolutionGuide();
  updateSelectionIndicator();
});

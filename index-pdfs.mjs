import fs from "fs";
import path from "path";
import axios from "axios";
import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

const CONFIG = {
  sheetId: "1RsnCxrAh6YrQyRil1Tb-zxkQ6k_y-Fo8Q5f__RWumqM",
  apiKey: "AIzaSyCWB1CoxDdi0Y0e-_MmUHLuc6hnChNUBHI",
  masterSheetName: "Sheet1",

  appsScriptWebAppUrl: "https://script.google.com/macros/s/AKfycbzh_fGRIkw-OlvMTyF0E7_IjWHW-tBmUNUDRmkD9G8p7lmb21SxDWJJ5cah3OLqGIHP/exec",

  localPdfFolder: "G:/我的雲端硬碟/工程資料庫",
  minUsefulTextLength: 20
};

function normalizeText(text) {
  return String(text || "")
    .replace(/\u0000/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function makeSummary(text) {
  return normalizeText(text).slice(0, 160);
}

async function fetchMasterSheet() {
  const url =
    `https://sheets.googleapis.com/v4/spreadsheets/${CONFIG.sheetId}/values/` +
    `${encodeURIComponent(CONFIG.masterSheetName)}?key=${CONFIG.apiKey}`;

  const res = await axios.get(url);
  const values = res.data.values || [];

  if (values.length < 2) return [];

  const headers = values[0];
  return values.slice(1).map((row) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = row[i] || "";
    });
    return obj;
  });
}

function getAllPdfFiles(dir) {
  const results = [];

  function walk(current) {
    const entries = fs.readdirSync(current, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);

      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".pdf")) {
        results.push(fullPath);
      }
    }
  }

  walk(dir);
  return results;
}

function getFileTypeFromPath(pdfPath) {
  const normalized = pdfPath.replace(/\\/g, "/");
  const parts = normalized.split("/");
  return parts.length >= 2 ? parts[parts.length - 2] : "";
}

function getDriveFileIdFromUrl(url) {
  const text = String(url || "").trim();
  if (!text) return "";

  const m1 = text.match(/\/d\/([a-zA-Z0-9_-]+)/);
  if (m1) return m1[1];

  const m2 = text.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m2) return m2[1];

  return "";
}

function buildDriveLinks(masterRow) {
  const fileId =
    String(masterRow["檔案ID"] || "").trim() ||
    getDriveFileIdFromUrl(masterRow["檔案連結"] || "") ||
    getDriveFileIdFromUrl(masterRow["預覽連結"] || "");

  return {
    fileId,
    openUrl: fileId ? `https://drive.google.com/file/d/${fileId}/view` : "",
    previewUrl: fileId ? `https://drive.google.com/file/d/${fileId}/preview` : ""
  };
}

function extractNativeText(textContent) {
  const text = textContent.items
    .map((item) => ("str" in item ? item.str : ""))
    .join(" ");

  return normalizeText(text);
}

async function extractPdfPages(pdfPath) {
  const data = new Uint8Array(fs.readFileSync(pdfPath));
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;

  const pages = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    console.log(`讀取第 ${i}/${pdf.numPages} 頁`);
    const page = await pdf.getPage(i);
    const textContent = await page.getTextContent();

    const nativeText = extractNativeText(textContent);

    pages.push({
      pageNumber: i,
      text: nativeText,
      usedOcr: false,
      isUsefulText: nativeText.length >= CONFIG.minUsefulTextLength
    });
  }

  return {
    totalPages: pdf.numPages,
    pages
  };
}

function buildIndexRows(masterRow, extracted, fileType) {
  const now = new Date().toISOString();
  const links = buildDriveLinks(masterRow);

  return extracted.pages.map((page) => ({
    文件ID: masterRow["文件ID"] || "",
    案件名稱: masterRow["案件名稱"] || "",
    文件類型: fileType || masterRow["文件類型"] || "",
    文件名稱: masterRow["文件名稱"] || "",
    檔案連結: links.fileId || "",
    頁碼: page.pageNumber,
    頁面標題: `第 ${page.pageNumber} 頁`,
    頁面全文: page.text || "",
    關鍵字摘要: makeSummary(page.text || ""),
    是否OCR: false,
    建立日期: now,
    更新日期: now,
    備註: page.isUsefulText ? "" : "原生文字過少，未做OCR"
  }));
}

async function sendRowsToSheet(rows) {
  const res = await axios.post(
    CONFIG.appsScriptWebAppUrl,
    {
      action: "upsertPages",
      rows
    },
    {
      headers: {
        "Content-Type": "application/json"
      }
    }
  );

  return res.data;
}

async function main() {
  console.log("讀取文件主檔...");
  const masterRows = await fetchMasterSheet();

  if (masterRows.length === 0) {
    console.log("文件主檔沒有資料，請先確認 Sheet1 內容。");
    return;
  }

  console.log("掃描 PDF 資料夾...");
  const localPdfs = getAllPdfFiles(CONFIG.localPdfFolder);

  if (localPdfs.length === 0) {
    console.log("找不到本機 PDF，請確認 localPdfFolder 是否正確。");
    return;
  }

  let successCount = 0;

  for (const pdfPath of localPdfs) {
    const fileName = path.basename(pdfPath);
    const fileType = getFileTypeFromPath(pdfPath);

    const masterRow = masterRows.find(
      (row) => String(row["文件名稱"] || "").trim() === fileName
    );

    if (!masterRow) {
      console.log(`略過：文件主檔找不到對應檔名 -> ${fileName}`);
      continue;
    }

    console.log(`開始解析：${fileName}（類型：${fileType}）`);

    try {
      const extracted = await extractPdfPages(pdfPath);
      const rows = buildIndexRows(masterRow, extracted, fileType);
      const result = await sendRowsToSheet(rows);

      console.log(`完成：${fileName}，共 ${rows.length} 頁`, result);
      successCount++;
    } catch (error) {
      console.error(`失敗：${fileName}`, error.message);
    }
  }

  console.log(`全部完成，成功匯入 ${successCount} 份 PDF。`);
}

main().catch((err) => {
  console.error("程式執行失敗：", err);
});
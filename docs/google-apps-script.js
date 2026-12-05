/**
 * 진주장례식장 업무공유 시스템 - Google Sheets 무료 저장소 연동 스크립트 (Code.gs)
 *
 * 사용 방법:
 * 1. Google Drive에서 새 Google 스프레드시트를 생성합니다.
 * 2. 상단 메뉴 [확장 프로그램] -> [Apps Script] 를 클릭합니다.
 * 3. 아래 코드를 붙여넣고 저장(Ctrl+S) 합니다.
 * 4. 우측 상단 [배포] -> [새 배포] -> 유형: [웹 앱] 선택
 *    - 다음 사용자 권한으로 실행: 나(본인)
 *    - 액세스 권한이 있는 사용자: 모든 사용자
 * 5. 발급된 웹 앱 URL을 진주장례식장 업무공유 앱 [저장소 설정]에 붙여넣습니다.
 */

const SHEET_NAME = '진주장례식장_DB';

function getOrCreateSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.getRange('A1:B1').setValues([['updatedAt', 'jsonPayload']]);
  }
  return sheet;
}

function doGet(e) {
  const sheet = getOrCreateSheet();
  const raw = sheet.getRange('B2').getValue();
  const data = raw ? JSON.parse(raw) : null;
  return ContentService.createTextOutput(JSON.stringify({ ok: true, data }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    if (body.action === 'save' && body.data) {
      const sheet = getOrCreateSheet();
      const now = new Date().toISOString();
      sheet.getRange('A2:B2').setValues([[now, JSON.stringify(body.data)]]);

      // 사람이 구글 시트에서도 바로 표로 열람할 수 있도록 요약 탭 동기화
      syncReadableSheet(body.data);
      return ContentService.createTextOutput(JSON.stringify({ ok: true, updatedAt: now }))
        .setMimeType(ContentService.MimeType.JSON);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: '잘못된 요청' }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: err.message }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function syncReadableSheet(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let view = ss.getSheetByName('업무현황_열람용');
  if (!view) view = ss.insertSheet('업무현황_열람용');
  view.clear();

  const header = ['일자', '유형', '분야', '중요도', '제목', '작성자', '확인자', '확인여부', '결재상태', '진행상태', '최종수정'];
  const rows = (data.tasks || []).map((t) => [
    t.date || '',
    t.type || '',
    t.category || '',
    t.priority || '',
    t.title || '',
    ((t.author?.role || '') + ' ' + (t.author?.name || '')).trim(),
    ((t.verifier?.role || '') + ' ' + (t.verifier?.name || '')).trim(),
    t.verifierConfirmed ? '확인완료' : '미확인',
    t.useApprovalLine ? (t.approvalLine || []).map((s) => s.stepLabel + ':' + s.status).join(' / ') : '-',
    t.status || '',
    t.updatedAt || '',
  ]);

  view.getRange(1, 1, 1, header.length).setValues([header]);
  if (rows.length > 0) {
    view.getRange(2, 1, rows.length, header.length).setValues(rows);
  }
}

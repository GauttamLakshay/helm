chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({id:'helm',title:'Use selection in Helm',contexts:['selection']});
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== 'helm' || !tab) return;
  chrome.sidePanel.open({windowId:tab.windowId});
  chrome.storage.session.set({['draft'+tab.windowId]:info.selectionText.slice(0,16000)});
});

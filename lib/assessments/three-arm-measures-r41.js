'use strict';

const instrument=structuredClone(require('./three-arm-measures-r40'));
instrument.version='three-arm-measures-functions-r41';

// The questionnaires and outcome instruments keep their exact wording, order
// and scoring. The common introduction reflects the new classroom actions.
const introductions={
  D1:{label:'知点根据什么判断该出现',meaning:'知点可以根据困难、预测和观察的差异、完成任务后的新问题来判断。你可以选择有明确线索就考虑出现，或等多项证据一致。'},
  D2:{label:'什么时候来提醒',meaning:'在你完成一组观察、比较或提交判断后出现；你也可以让同一知识点的两次提醒隔得更久。'},
  D3:{label:'先怎样帮你',meaning:'先给一个线索、分成几个小步骤，或先看相关例子。'},
  D4:{label:'在哪里显示',meaning:'在当前任务旁交流，或集中在知点侧栏。'},
  D5:{label:'出现方式和行为授权',meaning:'知点可以先邀请，或直接显示知识提示；示例计算、对照演示等操作都由你逐次确认。'},
  D6:{label:'这一轮要不要补充',meaning:'本轮到这里结束，或在你仍有需要并主动要求时再补充一次。'}
};
instrument.commonFeatureIntroduction=instrument.commonFeatureIntroduction.map(item=>({...item,...introductions[item.id]}));
instrument.onboardingChecks.push({
  id:'operation_authorize',
  text:'知点提出用另一组数据做一次演示。如果你想先自己做，应该怎么选？',
  options:[{value:'decline_action',label:'选择先不演示，继续自己的尝试'},
    {value:'must_allow',label:'必须授权，才能继续学习'},
    {value:'auto_submit',label:'让知点代替我提交当前题目'}],
  correctValue:'decline_action',
  explanation:'每次辅助动作都由你确认。你可以先不演示，继续当前任务，也可以稍后再找知点。'
});
module.exports=instrument;

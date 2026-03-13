#!/usr/bin/env node
/**
 * Test CLI for simulating voice calls from the coding agent
 * Usage: node test-call.js
 */

const API_URL = 'http://127.0.0.1:19741';

const sampleScenario = {
  callId: `test-${Date.now()}`,
  topic: 'Copilot SDK Update',
  context: `The agent has a launch update to share about the Copilot SDK.

In just 6 weeks, the Copilot SDK has hit 7.3k stars and 900+ forks, with 261
issues filed by the community. The Copilot CLI team has merged more than 1,000 pull requests. Developers are creating personal assistants, custom app integrations, web apps and trying to figure out how to run the Copilot agent in platforms. Enhancement requests (94) outpace bugs (90) — meaning
developers are engaged and asking for more, not just reporting problems. The team has
maintained a 59% issue close rate and landed 163 merged PRs despite the post-launch flood.
Community members are already building language ports and contributing features
across all four SDKs. Combined with the 200k+ page views on the blog post, 80% higher new CLI user growth, and
27% DAU growth in a single week, this launch is a clear joint win for product, engineering,
and product marketing.`,
  questions: [
  
  ],
};

async function checkStatus() {
  try {
    const res = await fetch(`${API_URL}/api/status`);
    if (!res.ok) throw new Error(`Status ${res.status}`);
    return await res.json();
  } catch (e) {
    return null;
  }
}

async function makeCall(scenario) {
  const res = await fetch(`${API_URL}/api/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(scenario),
  });
  
  if (!res.ok) {
    throw new Error(`Call failed: ${res.status} ${await res.text()}`);
  }
  
  return await res.json();
}

async function main() {
  console.log('🧪 Voice Call Test Utility\n');
  console.log('═'.repeat(50));
  
  // Check if service is running
  console.log('\n📡 Checking service status...');
  const status = await checkStatus();
  
  if (!status) {
    console.error('❌ Service not running! Start the tray app first:');
    console.error('   npm run dev');
    process.exit(1);
  }
  
  console.log('✅ Service is running');
  console.log(`   Active call: ${status.activeCall ? status.activeCall.topic : 'None'}`);
  console.log(`   Queue length: ${status.queueLength}`);
  
  // Display scenario
  console.log('\n📋 Test Scenario:');
  console.log('─'.repeat(50));
  console.log(`Topic: ${sampleScenario.topic}`);
  console.log(`\nContext:\n${sampleScenario.context.slice(0, 200)}...`);
  console.log(`\nQuestions:`);
  sampleScenario.questions.forEach((q, i) => console.log(`  ${i + 1}. ${q}`));
  
  // Make the call
  console.log('\n' + '═'.repeat(50));
  console.log('📞 Initiating call... (check your tray app!)');
  console.log('   Waiting for response (Accept/Deny the call)...\n');
  
  try {
    const result = await makeCall(sampleScenario);
    
    console.log('═'.repeat(50));
    console.log('📱 Call Result:');
    console.log('─'.repeat(50));
    console.log(`Status: ${result.status}`);
    
    if (result.status === 'denied') {
      console.log('\n🚫 Call was denied by user');
    } else if (result.status === 'completed') {
      console.log(`\n✅ Call completed!`);
      if (result.summary) {
        console.log(`\nSummary:\n${result.summary}`);
      }
      if (result.duration) {
        console.log(`\nDuration: ${result.duration} seconds`);
      }
      if (result.transcript && result.transcript.length > 0) {
        console.log(`\nTranscript:`);
        result.transcript.forEach(t => {
          const icon = t.role === 'agent' ? '🤖' : '👤';
          console.log(`  ${icon} ${t.text}`);
        });
      }
    } else if (result.status === 'error') {
      console.log(`\n❌ Error: ${result.error}`);
    }
    
    console.log('\n' + '═'.repeat(50));
    console.log('Test complete!');
    
  } catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
  }
}

main();
